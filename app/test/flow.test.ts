import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fillIn, nextTry, parseRetry, reasonOf } from '../src/core/flow'
import { canTrust, type MiniApp } from '../src/core/miniapp'
import { MiniApps, type MiniRun } from '../src/main/miniApps'
import { Scheduler } from '../src/main/scheduler'

// Monday, December 28, 2026.
const monday = (hour: number, minute = 0) => new Date(2026, 11, 28, hour, minute)
const { signal } = new AbortController()
const title = (en: string) => ({ en })

function start(answers: { ok: boolean; text: string }[], options: { repeatable?: boolean; root?: string; sent?: () => boolean } = {}) {
  const root = options.root ?? mkdtempSync(join(tmpdir(), 'zap-flow-')), builtIn = join(root, 'apps')
  const add = (id: string, manifest: object, code?: string) => {
    mkdirSync(join(builtIn, id), { recursive: true })
    writeFileSync(join(builtIn, id, 'SKILL.md'), `---\nname: ${id}\ndescription: ${id}\n---\n`)
    writeFileSync(join(builtIn, id, 'miniapp.json'), JSON.stringify({ version: '1.0.0', title: title(id), summary: title(id), ...manifest }))
    if (code) writeFileSync(join(builtIn, id, 'main.js'), code)
  }
  add('buy', { runs: 'code', sites: ['example.com'], changes: true, repeatable: options.repeatable ?? true, limit: title('Up to 5 a week') }, 'const run = () => "ok"')
  add('tell', { runs: 'send', via: 'kakaotalk', inputs: [{ name: 'message', type: 'text', label: title('Message') }] })
  const clock = { now: monday(9) }, notes: MiniRun[] = [], messages: string[] = [], trusted: boolean[] = []
  let asked = ''
  const perform = vi.fn(async (app: MiniApp, inputs: Record<string, string | number>, _: AbortSignal, trust: boolean) => {
    if (app.id === 'tell') {
      const ok = options.sent?.() ?? true
      if (ok) messages.push(String(inputs.message))
      return { ok, text: ok ? 'Sent' : 'Offline' }
    }
    trusted.push(trust)
    return answers.shift() ?? { ok: false, text: 'No more answers' }
  })
  const apps = new MiniApps(builtIn, join(root, 'own'), join(root, 'runs.json'), { language: () => 'en', approve: async () => true, known: () => true, agree: async () => true, saved: () => {}, report: () => {}, perform, unanswered: () => false })
  const host = {
    language: () => 'en' as const, now: () => clock.now, busy: () => false, confirm: async ({ more }: { more: string }) => { asked = more; return true },
    stillWanted: vi.fn(async () => false), notify: (run: MiniRun) => { notes.push(run) }, changed: () => {}, showBoard: () => {}, added: () => {},
  }
  const scheduler = new Scheduler(join(root, 'schedules.json'), apps, host)
  const at = async (time: Date) => { clock.now = time; await scheduler.tick() }
  return { scheduler, apps, host, at, notes, messages, trusted, perform, root, asked: () => asked, buys: () => trusted.length }
}
const weekly = {
  app: 'buy', when: { type: 'weekly', days: [1], time: '10:00' }, retry: { every_minutes: 180, for_hours: 24 }, without_asking: true,
  then: [{ app: 'tell', on: 'always', inputs: { message: 'Lotto: {result}' }, retry: { every_minutes: 10, for_hours: 1 } }],
}
const poor = { ok: false, text: 'Not enough money: 1,000' }

describe('steps', () => {
  it('shows everything it will do before it is saved', async () => {
    const flow = start([])
    expect(await flow.scheduler.add(weekly, signal)).toMatchObject({ ok: true })
    expect(flow.asked()).toContain('again every 3h for up to 1d')
    expect(flow.asked()).toContain('→ tell')
    expect(flow.asked()).toContain('Up to 5 a week')
  })
  it('tries again until it works, then sends the result and is done', async () => {
    const flow = start([poor, { ok: false, text: 'Not enough money: 2,000' }, { ok: true, text: 'Bought' }])
    await flow.scheduler.add(weekly, signal)
    await flow.at(monday(10))
    expect(flow.messages).toHaveLength(1)
    expect(flow.messages[0]).toMatch(/^Lotto: Not enough money: 1,000\nI'll try again/)
    await flow.at(monday(12, 59))
    expect(flow.buys()).toBe(1)
    await flow.at(monday(13))
    // The same reason again is not worth another message.
    expect(flow.messages).toHaveLength(1)
    await flow.at(monday(16))
    expect(flow.messages[1]).toBe('Lotto: Bought')
    await flow.at(monday(19))
    expect(flow.buys()).toBe(3)
    expect(flow.trusted).toEqual([true, true, true])
    expect(flow.scheduler.list[0]!.lately).toEqual([{ state: 'done', tries: 3 }, { state: 'done', tries: 1 }])
    expect(flow.scheduler.list[0]).toMatchObject({ enabled: true, progress: undefined, due: new Date(2027, 0, 4, 10).toISOString() })
  })
  it('gives up when the time is over, and says so', async () => {
    const flow = start(Array.from({ length: 9 }, () => ({ ...poor })))
    await flow.scheduler.add({ ...weekly, retry: { every_minutes: 180, for_hours: 6 } }, signal)
    for (const hour of [10, 13, 16, 19, 22]) await flow.at(monday(hour))
    expect(flow.buys()).toBe(3)
    expect(flow.messages.at(-1)).toBe('Lotto: Not enough money: 1,000')
    expect(flow.scheduler.list[0]?.progress).toBeUndefined()
  })
  it('sends a message again without buying again', async () => {
    let online = false
    const flow = start([{ ok: true, text: 'Bought' }], { sent: () => online })
    await flow.scheduler.add(weekly, signal)
    await flow.at(monday(10))
    expect(flow.messages).toEqual([])
    online = true
    await flow.at(monday(10, 10))
    expect(flow.messages).toEqual(['Lotto: Bought'])
    expect(flow.buys()).toBe(1)
  })
  it('goes on after Zap was closed', async () => {
    const flow = start([poor])
    await flow.scheduler.add(weekly, signal)
    await flow.at(monday(10))
    const later = start([{ ok: true, text: 'Bought' }], { root: flow.root })
    await later.at(monday(12))
    expect(later.buys()).toBe(0)
    await later.at(monday(15))
    expect(later.messages).toEqual(['Lotto: Bought'])
  })
  it.each([[true, 1], [false, 0]])('was closed in the middle of buying, repeatable %s', async (repeatable, buys) => {
    const flow = start([], { repeatable })
    const { retry: _, without_asking: __, ...plain } = weekly
    await flow.scheduler.add(plain, signal)
    void flow.perform.mockImplementationOnce(() => new Promise(() => {}))
    void flow.at(monday(10))
    await vi.waitFor(() => expect(flow.perform).toHaveBeenCalled())
    const later = start([{ ok: true, text: 'Bought' }], { root: flow.root, repeatable })
    await later.at(monday(10, 5))
    expect(later.buys()).toBe(buys)
  })
  it('takes the branch that fits', async () => {
    for (const [ok, sent] of [[true, 'yes'], [false, 'no']] as const) {
      const flow = start([{ ok, text: '' + ok }])
      await flow.scheduler.add({ app: 'buy', when: weekly.when, then: [{ app: 'tell', inputs: { message: 'yes' } }, { app: 'tell', on: 'failed', inputs: { message: 'no' } }] }, signal)
      await flow.at(monday(10))
      expect(flow.messages).toEqual([sent])
      expect(flow.trusted).toEqual([false])
    }
  })
  it('does not send again when nobody knows whether it arrived', async () => {
    const flow = start([{ ok: true, text: 'Bought' }])
    await flow.scheduler.add(weekly, signal)
    const real = flow.perform.getMockImplementation()!
    let tries = 0
    flow.perform.mockImplementation(async (...given) => given[0].id === 'tell' ? (tries++, { ok: false, text: 'Not sure', final: true }) : real(...given))
    await flow.at(monday(10))
    await flow.at(monday(10, 30))
    expect(tries).toBe(1)
    expect(flow.notes.at(-1)).toMatchObject({ result: 'failed', text: 'Not sure' })
  })
  it('lets no result choose who gets a message', async () => {
    const flow = start([])
    writeFileSync(join(flow.root, 'apps/tell/miniapp.json'), JSON.stringify({ version: '1.0.0', title: title('t'), summary: title('t'), runs: 'send', via: 'kakaotalk', inputs: [{ name: 'to', type: 'text', label: title('To') }, { name: 'message', type: 'text', label: title('Message') }] }))
    flow.apps.load()
    const to = (name: string) => flow.scheduler.add({ app: 'buy', when: weekly.when, then: [{ app: 'tell', inputs: { to: name, message: '{result}' } }] }, signal)
    expect(await to('{result}')).toMatchObject({ ok: false })
    expect(await to('Mina')).toMatchObject({ ok: true })
    expect(flow.asked()).toContain('→ t: Mina')
  })
  it('stops for good when it is turned off or stopped', async () => {
    const flow = start([poor, { ok: true, text: 'Bought' }])
    await flow.scheduler.add(weekly, signal)
    await flow.at(monday(10))
    flow.scheduler.setEnabled(flow.scheduler.list[0]!.id, false)
    await flow.at(monday(13))
    expect(flow.buys()).toBe(1)
  })
  it('asks again once the mini-app is not the one the user agreed to', async () => {
    const flow = start([{ ok: true, text: 'Bought' }])
    await flow.scheduler.add(weekly, signal)
    writeFileSync(join(flow.root, 'apps/buy/main.js'), 'const run = () => "changed"')
    flow.apps.load()
    await flow.at(monday(10))
    expect(flow.trusted).toEqual([false])
  })
  it('finishes a one-time schedule only after its last try', async () => {
    const flow = start([poor, { ok: true, text: 'Bought' }])
    await flow.scheduler.add({ ...weekly, when: { type: 'once', at: '2026-12-28T10:00' } }, signal)
    await flow.at(monday(10))
    expect(flow.scheduler.list).toHaveLength(1)
    await flow.at(monday(13))
    expect(flow.messages.at(-1)).toBe('Lotto: Bought')
    expect(flow.scheduler.list).toEqual([])
  })
  it('refuses to repeat or trust what is not safe', async () => {
    const flow = start([], { repeatable: false })
    expect(await flow.scheduler.add(weekly, signal)).toMatchObject({ ok: false })
    expect(await flow.scheduler.add({ ...weekly, retry: undefined }, signal)).toMatchObject({ ok: false })
    expect(canTrust({ ...flow.apps.apps[0]!, code: undefined })).toBe(false)
  })
})

describe('parts', () => {
  it('counts tries', () => {
    expect(nextTry({ every: 60, hours: 2 }, monday(10), monday(11))).toEqual(monday(12))
    expect(nextTry({ every: 60, hours: 2 }, monday(10), monday(11, 1))).toBeUndefined()
    expect(() => parseRetry({ every_minutes: 1, for_hours: 1 })).toThrow()
    expect(() => parseRetry({ every_minutes: 120, for_hours: 1 })).toThrow()
  })
  it('compares reasons and fills in results as they are', () => {
    expect(reasonOf('Balance 1,000')).toBe(reasonOf('Balance 2,500'))
    expect(fillIn({ message: 'A {result}', n: 1 }, '$& {result}')).toEqual({ message: 'A $& {result}', n: 1 })
  })
})
