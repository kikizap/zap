import { describe, expect, it } from 'vitest'
import catalog from '../../locales/catalog.json'
import { text } from '../src/core/catalog'
import type { BoardRow } from '../src/core/board'
import { describeLook, readLook } from '../src/core/look'
import { failures, type About, type Outcome } from '../src/core/conversation'
import { readTalks, retell, Talks, type Talk } from '../src/core/talks'

function setUp(saved: unknown = []) {
  const live = { onText: (_: string) => {}, finish: (_: Outcome) => {}, cancels: 0, now: new Date('2026-12-31T09:00:00Z'), abouts: [] as About[], flows: ['old'], kept: [] as Talk[] }
  let ids = 0
  const talks = new Talks({
    now: () => live.now, id: () => `t${++ids}`, flows: () => [...live.flows],
    answer: (_, about, onText) => {
      live.abouts.push(about)
      live.onText = onText
      return new Promise(resolve => { live.finish = resolve })
    },
    cancel: () => { live.cancels++ }, save: list => { live.kept = structuredClone(list) }, changed: () => {}, typing: () => {},
  }, saved)
  const say = async (words: string, answer = 'Hello.') => {
    const sent = talks.send(words)
    live.onText(answer)
    live.finish({ ok: true })
    await sent
  }
  const later = (minutes: number) => { live.now = new Date(live.now.getTime() + minutes * 60_000) }
  const told = () => talks.view.lines.map(line => line.stopped ? 'stopped' : line.failure ?? line.text)
  return { talks, live, say, later, told }
}

describe('talks', () => {
  it('keeps what was said, and names a talk after the first request', async () => {
    const { talks, live, say, told } = setUp()
    await say('  Introduce yourself \nplease ')
    await say('And again', 'Zap!')
    expect(told()).toEqual(['Introduce yourself \nplease', 'Hello.', 'And again', 'Zap!'])
    expect(talks.view).toMatchObject({ name: 'Introduce yourself', working: false, talks: [{ last: 'Zap!' }] })
    expect(live.abouts.map(({ talk, earlier }) => [talk, earlier])).toEqual([['t1', ''], ['t1', 'User: Introduce yourself \nplease\nZap: Hello.']])
    // It is there again the next time Zap starts.
    expect(setUp(live.kept).talks.view.talks).toHaveLength(1)
  })

  it('ignores an answer that arrives after stopping', async () => {
    const { talks, live, told } = setUp()
    const sent = talks.send('Hi')
    live.onText('Half')
    talks.stop()
    live.onText('Too late')
    live.finish({ ok: true })
    await sent
    expect([told(), talks.working, live.cancels]).toEqual([['Hi', 'stopped'], false, 1])
  })

  it('lets a new message take the place of one still being answered', async () => {
    const { talks, live, say, told } = setUp()
    void talks.send('First')
    const finish = live.finish
    await say('Second', 'Done.')
    finish({ ok: true })
    await Promise.resolve()
    expect([told(), live.cancels]).toEqual([['First', 'Second', 'Done.'], 1])
  })

  it('shows failures instead of half an answer', async () => {
    const { talks, live, told } = setUp()
    const sent = talks.send('Hi')
    live.onText('Half an ans')
    live.finish({ ok: false, failure: 'codexLimit' })
    await sent
    expect(told()).toEqual(['Hi', 'codexLimit'])
    await talks.perform('Weather', async () => ({ ok: false, text: 'No such city.' }))
    expect(talks.view.lines.at(-1)).toMatchObject({ text: 'No such city.', failed: true })
  })

  it('starts a new talk after an hour of silence, and can go back', async () => {
    const { talks, live, say, later, told } = setUp()
    await say('Morning')
    later(59)
    talks.rest()
    expect(talks.view.id).toBe('t1')
    later(1)
    talks.rest()
    expect(talks.view).toMatchObject({ id: undefined, lines: [], back: { name: 'Morning', late: true } })
    talks.resume()
    // Looking at it counts, so it does not end again right away.
    talks.rest()
    expect([talks.view.id, talks.view.back]).toEqual(['t1', undefined])
    await say('Where were we?')
    expect(live.abouts.at(-1)!.earlier).toBe('User: Morning\nZap: Hello.')
    later(200)
    // Zap was closed in between.
    expect(setUp(live.kept).talks.view.lines).toHaveLength(4)
    talks.rest()
    await say('Something else')
    expect([told(), talks.view.talks.map(({ name }) => name), talks.view.back]).toEqual([['Something else', 'Hello.'], ['Something else', 'Morning'], undefined])
  })

  it('does not end, change or lose a talk in the middle of something', async () => {
    const { talks, live, say, later } = setUp()
    await say('One')
    talks.fresh()
    const sent = talks.send('Two')
    later(300)
    talks.rest()
    talks.fresh()
    talks.open('t1')
    talks.remove('t2')
    expect(talks.view).toMatchObject({ id: 't2', working: true })
    live.onText('Done.')
    live.finish({ ok: true })
    await sent
    talks.ask({ doing: 'sending', name: '', host: '' })
    later(300)
    talks.rest()
    expect(talks.view.id).toBe('t2')
    talks.ask(undefined)
    talks.rest()
    expect(talks.view.id).toBeUndefined()
  })

  it('removes a talk for good unless that is taken back', async () => {
    const { talks, live, say } = setUp()
    for (const words of ['One', 'Two', 'Three']) { talks.fresh(); await say(words) }
    const names = () => talks.view.talks.map(({ name }) => name)
    talks.remove('t2')
    expect([names(), live.kept.length, talks.view.id]).toEqual([['Three', 'One'], 2, 't3'])
    talks.undo()
    expect(names()).toEqual(['Three', 'Two', 'One'])
    talks.remove('t3')
    expect([names(), talks.view.id]).toEqual([['Two', 'One'], undefined])
    talks.undo()
    expect([names(), talks.view.id]).toEqual([['Three', 'Two', 'One'], 't3'])
  })

  it('remembers which workflows an answer made, and the steps on the way', async () => {
    const { talks, live } = setUp()
    talks.note({ doing: 'reading', host: 'not.for.this' })
    const sent = talks.send('Every morning')
    talks.note({ doing: 'opening', host: 'a.com' })
    talks.note({ doing: 'opening', host: 'a.com' })
    talks.note({ doing: 'reading', host: 'a.com' })
    expect(talks.view.steps.map(({ doing }) => doing)).toEqual(['opening', 'reading'])
    live.flows.push('new')
    live.onText('Made it.')
    live.finish({ ok: true })
    await sent
    expect(talks.view.lines.at(-1)!.made).toEqual(['new'])
  })

  it('takes only what makes sense from a damaged file', () => {
    expect(readTalks('nonsense')).toEqual([])
    const at = '2026-12-31T08:30:00Z'
    expect(readTalks([null, { id: 'a' }, { id: 'b', name: 'B', lines: [{ from: 'me', text: 'hi', at }, { from: 'you', text: 'x', at }, { from: 'zap', text: 'y', at: 'soon' }, null] }]))
      .toEqual([{ id: 'b', name: 'B', lines: [{ from: 'me', text: 'hi', at }] }])
  })

  it('tells a program the end of a long talk', () => {
    const lines = Array.from({ length: 50 }, (_, n) => ({ from: 'me' as const, text: `${n} ${'x'.repeat(300)}`, at: '' }))
    const told = retell({ id: 'a', name: '', lines }, 1000)
    expect(told.split('\n').map(line => line.slice(0, 8))).toEqual(['User: 47', 'User: 48', 'User: 49'])
  })
})

describe('what the user has on screen', () => {
  const row = (more: object) => ({ id: 'n', title: 'News', when: 'Weekdays 8:00 AM', time: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '08:00' }, due: new Date(2027, 0, 1, 8).toISOString(), state: 'waiting', steps: [{ app: 'hn', title: 'Hacker News', kind: 'web', inputs: {}, retry: { every: 60, hours: 6 } }, { app: 'phone', title: 'iPhone', kind: 'message', inputs: { message: '{result}' }, on: 'done' }], late: 'run', onlyChanges: false, trusted: false, acts: false, runs: [], ...more }) as unknown as BoardRow
  const daily = row({ id: 'w', title: 'Weather', time: { type: 'daily', time: '07:30' }, due: new Date(2027, 0, 1, 7, 30).toISOString() })
  const now = new Date(2026, 11, 31, 12)

  it('names every run of the coming days, and what happens when one fails', () => {
    const told = describeLook({ page: 'home', name: 'next week' }, { rows: [row({}), daily, row({ id: 'x', title: 'Off', state: 'off' })], apps: [] }, now)
    expect(told).toContain('- Monday, January 4: 7:30 AM "Weather", 8:00 AM "News"')
    expect(told).toContain('- Saturday, January 2: 7:30 AM "Weather"\n')
    expect(told).toContain('does "Hacker News" (if it fails, again every 1h for up to 6h), then "iPhone" when that worked')
    expect(told).not.toMatch(/January \d+: .*"Off"/)
  })
  it('tells about one workflow, and takes nothing odd from the window', () => {
    expect(describeLook({ page: 'flow', id: 'n' }, { rows: [row({})], apps: [] }, now)).toContain('Step 1: Hacker News, inputs {}. Trying again: if it fails')
    expect([readLook({ page: 'everything' }), readLook(null), readLook({ page: 'flow', id: 3, name: 'x'.repeat(200) })]).toEqual([undefined, undefined, { page: 'flow', id: undefined, name: 'x'.repeat(80) }])
  })
})

describe('catalog', () => {
  it('has every line in both languages', () => {
    expect(Object.keys(catalog.languages.ko).sort()).toEqual(Object.keys(catalog.languages.en).sort())
    expect(Object.keys(catalog.languages.en)).toEqual(expect.arrayContaining([...failures]))
  })
  it('falls back to English', () => {
    expect(text('send', 'ko', { en: { send: 'Send' }, ko: {} })).toBe('Send')
  })
})
