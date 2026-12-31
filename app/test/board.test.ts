import { expect, it } from 'vitest'
import { countdown, telling, weeksOf, wentWrong, type BoardRow, type BoardRun, type Weeks } from '../src/core/board'

it('counts down in the two biggest units', () => {
  const minute = 60_000, hour = 60 * minute, day = 24 * hour
  expect(countdown(4 * day + hour + 5 * minute, 'ko')).toBe('4일 1시간')
  expect(countdown(2 * hour, 'en')).toBe('2h')
  expect(countdown(day + 5 * minute, 'en')).toBe('1d')
  expect(countdown(-5, 'ko')).toBe('1분')
})

const row = (id: string, more: Partial<BoardRow>): BoardRow => ({ id, title: id, when: '', time: { type: 'daily', time: '09:00' }, state: 'waiting', steps: [], late: 'run', onlyChanges: false, trusted: false, acts: false, runs: [], ...more })
// A Thursday.
const now = new Date(2026, 11, 31, 22, 15), iso = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
const ran = (schedule: string | undefined, at: string, ok = true, app = 'a'): BoardRun => ({ app, kind: 'web', schedule, mark: '', ok, title: '', text: '', started: at })
const states = ({ days }: Weeks) => days.map(({ items }) => items.map(({ state }) => state).join())

it('lays out this week and the next from Sunday, and points at the next one that acts', () => {
  const done = [ran('news', iso(31, 9)), ran('lotto', iso(30, 23))], week = weeksOf([
    row('news', { due: iso(32, 9) }),
    row('lotto', { due: iso(33, 9), time: { type: 'weekly', days: [6], time: '09:00' }, acts: true }),
    row('off', { due: iso(33, 9), state: 'off' }),
  ], done, now)
  expect(week.days.map(({ date }) => date.getDate())).toEqual([27, 28, 29, 30, 31, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  expect(week.today).toBe(4)
  expect(week.days[3]!.items).toEqual([{ id: 'lotto', state: 'done', at: iso(30, 23), runs: [done[1]] }])
  expect(week.days[4]!.items).toEqual([{ id: 'news', state: 'done', at: iso(31, 9), runs: [done[0]] }])
  expect(week.days[6]!.items.map(({ id }) => id).sort()).toEqual(['lotto', 'news'])
  expect(week.days[13]!.items.map(({ id }) => id).sort()).toEqual(['lotto', 'news'])
  expect(week.days.flatMap(({ items }) => items).some(({ id }) => id === 'off')).toBe(false)
  expect(week.star).toEqual({ id: 'lotto', at: iso(33, 9), day: 6 })
})
it('starts on Sunday whatever day it is', () => {
  const first = (day: number, back = 0) => { const { days, today } = weeksOf([], [], new Date(2026, 11, day, 12), back); return [days[0]!.date.getDate(), days.length, today] }
  expect(first(27)).toEqual([27, 14, 0])
  expect(first(33)).toEqual([27, 14, 6])
  expect(first(34)).toEqual([3, 14, 0])
  expect(first(31, 2)).toEqual([13, 28, 18])
})
it('keeps how the earlier days went, and in which step', () => {
  const alert = ran('news', iso(28, 10), true, 'b'), wrong = ran('news', iso(28, 9), false)
  const week = weeksOf([row('news', { due: iso(32, 9) })], [
    // Tried again and went well.
    ran('news', iso(30, 12)), ran('news', iso(30, 9), false),
    // The alert went well, what it was about did not.
    alert, wrong,
    ran('news', iso(26, 9)),
  ], now)
  expect(states(week)).toEqual(['', 'failed', '', 'done', '', ...Array(9).fill('soon')])
  expect(week.days[1]!.items[0]).toMatchObject({ at: iso(28, 9), runs: [wrong, alert] })
  expect(telling(week.days[1]!.items[0]!)).toBe(wrong)
  expect(states(weeksOf([], [ran('news', iso(26, 9))], now, 1)).slice(0, 8)).toEqual(['', '', '', '', '', '', 'done', ''])
})
it('keeps what was run by hand, each by itself, and what a removed workflow did', () => {
  const { days } = weeksOf([], [ran(undefined, iso(29, 15)), ran(undefined, iso(29, 14)), ran('gone', iso(28, 9))], now)
  expect(days[2]!.items.map(({ id, at }) => [id, at])).toEqual([[undefined, iso(29, 14)], [undefined, iso(29, 15)]])
  expect(days[1]!.items).toMatchObject([{ id: 'gone', state: 'done' }])
})
it('leaves one that is overdue on today, not on an earlier day', () => {
  const week = weeksOf([row('late', { due: iso(29, 9), time: { type: 'once', at: '2026-12-29T09:00' } })], [], now)
  expect(states(week)).toEqual(['', '', '', '', 'soon', ...Array(9).fill('')])
  expect(week.star).toMatchObject({ id: 'late', day: 4 })
})
it('gives one that runs every few hours a single place a day', () => {
  const runs = [ran('rate', iso(31, 22)), ran('rate', iso(31, 21)), ran('rate', iso(30, 23)), ran('rate', iso(30, 22))]
  const { days } = weeksOf([row('rate', { time: { type: 'hours', every: 1 }, due: iso(31, 23) })], runs, now)
  expect(days.map(({ items }) => items.length)).toEqual([0, 0, 0, 1, ...Array(10).fill(1)])
  expect(days[3]!.items[0]).toEqual({ id: 'rate', state: 'done', at: iso(30, 23), runs: [runs[2]] })
  expect(days[4]!.items[0]).toEqual({ id: 'rate', state: 'done', at: undefined, runs: [runs[0]] })
})
it('shows what is running, tried again or far away', () => {
  const failed = ran('again', iso(31, 21), false), { days, star } = weeksOf([
    row('busy', { state: 'running', due: iso(32, 9) }),
    row('again', { state: 'retrying', next: iso(31, 23), due: iso(32, 9) }),
  ], [failed], now)
  expect(days[4]!.items.map(({ id, state }) => `${id} ${state}`)).toEqual(['busy running', 'again retrying'])
  expect(days[4]!.items[1]!.runs).toEqual([failed])
  expect(star).toMatchObject({ id: 'again', day: 4 })
  // Tried again tomorrow: today still says that it went wrong.
  expect(states(weeksOf([row('again', { state: 'retrying', next: iso(32, 1), due: iso(33, 9) })], [failed], now)).slice(4, 7)).toEqual(['failed', 'retrying', 'soon'])
  expect(weeksOf([row('soon', { due: iso(35, 9), time: { type: 'weekly', days: [1], time: '09:00' } })], [], now).star).toEqual({ id: 'soon', at: iso(35, 9), day: 8 })
  expect(weeksOf([row('far', { due: iso(50, 9), time: { type: 'monthly', day: 19, time: '09:00' } })], [], now).star).toEqual({ id: 'far', at: iso(50, 9), day: undefined })
  expect(weeksOf([], [], now).star).toBeUndefined()
})
it('notices a failed step behind an alert that went well', () => {
  const step = { app: 'a', title: '', kind: 'web' as const, inputs: {} }
  const failed = row('x', { steps: [{ ...step, state: 'failed' }, { ...step, state: 'done' }], runs: [ran('x', iso(31, 9))] })
  expect(wentWrong(failed)).toBe(true)
  expect(wentWrong({ ...failed, state: 'running' })).toBe(false)
  expect(wentWrong(row('y', { runs: [ran('x', iso(31, 9))] }))).toBe(false)
})
