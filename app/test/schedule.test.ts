import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { describeWhen, latestDue, nextAfter, parseWhen, type Schedule, type When } from '../src/core/schedule'
import { MiniApps, type MiniRun } from '../src/main/miniApps'
import { Scheduler } from '../src/main/scheduler'

// Tuesday, December 29, 2026, 19:00 local time.
const now = new Date(2026, 11, 29, 19, 0)
const at = (...parts: [number, number, number, number, number]) => new Date(...parts)

describe('times', () => {
  it.each<[string, When, Date | undefined]>([
    ['later today', { type: 'daily', time: '21:00' }, at(2026, 11, 29, 21, 0)],
    ['tomorrow', { type: 'daily', time: '09:00' }, at(2026, 11, 30, 9, 0)],
    ['exactly now means next time', { type: 'daily', time: '19:00' }, at(2026, 11, 30, 19, 0)],
    ['Saturday', { type: 'weekly', days: [6], time: '21:00' }, at(2027, 0, 2, 21, 0)],
    ['same weekday next week', { type: 'weekly', days: [2], time: '08:00' }, at(2027, 0, 5, 8, 0)],
    ['next month', { type: 'monthly', day: 1, time: '09:00' }, at(2027, 0, 1, 9, 0)],
    ['every three hours', { type: 'hours', every: 3 }, at(2026, 11, 29, 22, 0)],
    ['once, gone', { type: 'once', at: '2026-12-29T18:00' }, undefined],
  ])('%s', (_, when, expected) => expect(nextAfter(when, now)).toEqual(expected))
  it('uses the last day of a short month', () => expect(nextAfter({ type: 'monthly', day: 31, time: '09:00' }, at(2027, 1, 1, 0, 0))).toEqual(at(2027, 1, 28, 9, 0)))
  it('keeps only the latest of several missed times', () =>
    expect(latestDue({ type: 'daily', time: '09:00' }, at(2026, 11, 26, 9, 0), now)).toEqual(at(2026, 11, 29, 9, 0)))
  it.each([[{ type: 'daily', time: '9:00' }], [{ type: 'daily', time: '24:00' }], [{ type: 'weekly', days: [], time: '09:00' }], [{ type: 'weekly', days: [7], time: '09:00' }],
    [{ type: 'hours', every: 0 }], [{ type: 'once', at: '2026-12-29T18:59' }], [{ type: 'minutes', every: 1 }], [undefined]])('refuses %j', value => expect(() => parseWhen(value, now)).toThrow())
  it('says it in the user\'s language', () => {
    expect(describeWhen({ type: 'weekly', days: [6], time: '21:00' }, 'ko')).toBe('매주 토요일 오후 9:00')
    expect(describeWhen({ type: 'hours', every: 1 }, 'en')).toBe('Every hour')
    expect(describeWhen({ type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30' }, 'ko')).toBe('평일 오전 7:30')
    expect(describeWhen({ type: 'weekly', days: [1, 3], time: '07:30' }, 'en')).toMatch(/^Every Mon, Wed 7:30/)
  })
})

describe('scheduler', () => {
  function start(options: { yes?: boolean; saved?: Partial<Schedule>; changes?: boolean; perform?: (signal: AbortSignal) => Promise<{ ok: boolean; text: string }> } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'zap-')), file = join(root, 'schedules.json'), builtIn = join(root, 'apps')
    cpSync(join(import.meta.dirname, '../miniapps/weather-today'), join(builtIn, 'weather-today'), { recursive: true })
    if (options.changes) {
      const place = join(builtIn, 'weather-today/miniapp.json')
      writeFileSync(place, JSON.stringify({ ...JSON.parse(readFileSync(place, 'utf8')), changes: true }))
    }
    if (options.saved) writeFileSync(file, JSON.stringify([{ id: 'one', app: 'weather-today', inputs: {}, when: { type: 'daily', time: '09:00' }, late: 'run', onlyChanges: false, enabled: true, ...options.saved }]))
    const clock = { now }, notes: MiniRun[] = [], state = { busy: false }
    const perform = vi.fn(async (_app: unknown, _inputs: unknown, signal: AbortSignal) => options.perform ? options.perform(signal) : { ok: true, text: 'Sunny' })
    const apps = new MiniApps(builtIn, join(root, 'own'), join(root, 'runs.json'), { language: () => 'en', approve: async () => true, known: () => true, report: () => {}, perform, unanswered: () => false, agree: async () => true, saved: () => {} })
    const host = {
      language: () => 'en' as const, now: () => clock.now, busy: () => state.busy, confirm: vi.fn(async () => options.yes ?? true),
      stillWanted: vi.fn(async () => options.yes ?? true), notify: (run: MiniRun) => { notes.push(run) }, changed: () => {}, showBoard: () => {}, added: vi.fn(),
    }
    return { scheduler: new Scheduler(file, apps, host), apps, host, clock, notes, state, perform, file }
  }
  const { signal } = new AbortController()
  const daily = { app: 'weather-today', when: { type: 'daily', time: '21:00' } }

  it('saves only what the user agreed to, and remembers it', async () => {
    const no = start({ yes: false })
    expect((await no.scheduler.add(daily, signal)).ok).toBe(false)
    expect(no.scheduler.list).toEqual([])
    const yes = start()
    expect((await yes.scheduler.add(daily, signal)).ok).toBe(true)
    expect(JSON.parse(readFileSync(yes.file, 'utf8'))[0].due).toBe(at(2026, 11, 29, 21, 0).toISOString())
  })
  it('runs once at its time and moves on', async () => {
    const { scheduler, clock, notes, perform } = start()
    await scheduler.add(daily, signal)
    await scheduler.tick()
    expect(perform).not.toHaveBeenCalled()
    clock.now = at(2026, 11, 29, 21, 0)
    await scheduler.tick()
    await scheduler.tick()
    expect(perform).toHaveBeenCalledTimes(1)
    expect(notes).toMatchObject([{ result: 'done', text: 'Sunny' }])
    expect(scheduler.list[0]?.due).toBe(at(2026, 11, 30, 21, 0).toISOString())
  })
  it('drops a one-time schedule once it had its turn, and keeps its result', async () => {
    const { scheduler, clock, apps, file } = start()
    await scheduler.add({ app: 'weather-today', when: { type: 'once', at: '2026-12-29T20:00' } }, signal)
    clock.now = at(2026, 11, 29, 20, 0)
    await scheduler.tick()
    expect(scheduler.list).toEqual([])
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual([])
    expect(apps.runs()).toMatchObject([{ result: 'done', text: 'Sunny' }])
  })
  it('keeps a one-time schedule that the user turned off before its time', async () => {
    const once = { when: { type: 'once' as const, at: '2026-12-30T09:00' }, enabled: false }
    expect(start({ saved: once }).scheduler.list).toHaveLength(1)
    expect(start({ saved: { ...once, last: now.toISOString() } }).scheduler.list).toEqual([])
  })
  it('catches up once after days away', async () => {
    const { scheduler, perform } = start({ saved: { due: at(2026, 11, 26, 9, 0).toISOString() } })
    await scheduler.tick()
    await scheduler.tick()
    expect(perform).toHaveBeenCalledTimes(1)
  })
  it.each([['skipping late runs', { late: 'skip' as const, due: at(2026, 11, 29, 9, 0).toISOString() }], ['more than a week late', { when: { type: 'once' as const, at: '2026-12-20T09:00' }, due: at(2026, 11, 20, 9, 0).toISOString() }],
    ['a mini-app that is gone', { app: 'gone', due: at(2026, 11, 29, 19, 0).toISOString() }]])('tells the user instead of running: %s', async (_, saved) => {
    const { scheduler, perform, notes } = start({ saved })
    await scheduler.tick()
    expect(perform).not.toHaveBeenCalled()
    expect(notes).toMatchObject([{ result: 'skipped' }])
  })
  it('asks before a late run that can change something', async () => {
    const { scheduler, perform, host } = start({ saved: { due: at(2026, 11, 29, 9, 0).toISOString() }, changes: true, yes: false })
    await scheduler.tick()
    expect(host.stillWanted).toHaveBeenCalled()
    expect(perform).not.toHaveBeenCalled()
  })
  it('stays quiet when nothing changed', async () => {
    const { scheduler, clock, notes, perform } = start({ saved: { onlyChanges: true, due: now.toISOString() } })
    await scheduler.tick()
    clock.now = at(2026, 11, 30, 9, 0)
    await scheduler.tick()
    expect(perform).toHaveBeenCalledTimes(2)
    expect(notes).toHaveLength(1)
  })
  it('waits for the user, and the user\'s next request waits for it', async () => {
    let finish = () => {}
    const { scheduler, state, perform } = start({ saved: { due: now.toISOString() }, perform: () => new Promise(resolve => { finish = () => resolve({ ok: true, text: 'Sunny' }) }) })
    state.busy = true
    await scheduler.tick()
    expect(perform).not.toHaveBeenCalled()
    state.busy = false
    const run = scheduler.tick()
    await vi.waitFor(() => expect(perform).toHaveBeenCalled())
    let free = false
    const waiting = scheduler.free().then(() => { free = true })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(free).toBe(false)
    finish()
    await Promise.all([run, waiting])
    expect(free).toBe(true)
  })
  it('can be stopped, and says when it could not start', async () => {
    const stopped = start({ saved: { due: now.toISOString() }, perform: signal => new Promise(resolve => signal.addEventListener('abort', () => resolve({ ok: false, text: 'Stopped' }))) })
    const run = stopped.scheduler.tick()
    await vi.waitFor(() => expect(stopped.perform).toHaveBeenCalled())
    stopped.scheduler.halt()
    await run
    expect(stopped.notes).toMatchObject([{ result: 'stopped' }])
    const refused = start({ saved: { due: now.toISOString() } })
    refused.apps.runFull = async () => ({ ok: false, text: 'Missing input' })
    await refused.scheduler.tick()
    expect(refused.notes).toMatchObject([{ result: 'failed', text: 'Missing input' }])
  })
  it('turns off, on and removes', async () => {
    const { scheduler } = start()
    await scheduler.add(daily, signal)
    const { id } = scheduler.list[0]!
    scheduler.setEnabled(id, false)
    expect(scheduler.list[0]?.due).toBeUndefined()
    scheduler.setEnabled(id, true)
    expect(scheduler.list[0]?.due).toBe(at(2026, 11, 29, 21, 0).toISOString())
    expect(await scheduler.call('schedule_change', { id, action: 'remove' }, signal)).toMatchObject({ ok: true })
    expect(scheduler.list).toEqual([])
  })
})
