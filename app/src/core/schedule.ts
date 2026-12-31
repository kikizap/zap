import type { Language } from './catalog'
import type { Progress, Retry, Step, StepProgress } from './flow'

/** Local time on the user's computer. Weekdays count from Sunday, 0. */
export type When =
  | { type: 'once'; at: string }
  | { type: 'hours'; every: number }
  | { type: 'daily'; time: string }
  | { type: 'weekly'; days: number[]; time: string }
  | { type: 'monthly'; day: number; time: string }

export interface Schedule {
  id: string
  app: string
  inputs: Record<string, string | number>
  when: When
  /** What to do when the computer was off or asleep at the time. */
  late: 'run' | 'skip'
  /** Stay quiet when the result is the same as last time. */
  onlyChanges: boolean
  enabled: boolean
  /** The next time, as an ISO date. Missing once there is none. */
  due?: string
  last?: string
  /** What the user calls it. */
  name?: string
  /** For the mini-app above. */
  retry?: Retry
  /** What comes after it. */
  then?: Step[]
  /** The exact contents of the mini-app that may buy or send in this schedule without asking each time. */
  trust?: string
  progress?: Progress
  /** How the steps of the latest finished round went. */
  lately?: StepProgress[]
}

export class ScheduleError extends Error {}
const fail = (message: string): never => { throw new ScheduleError(message) }
const clock = (time: unknown): [number, number] => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(time))
  return match ? [Number(match[1]), Number(match[2])] : fail('A time looks like 09:00 or 21:30.')
}
const whole = (value: unknown, from: number, to: number, what: string) =>
  Number.isInteger(value) && (value as number) >= from && (value as number) <= to ? value as number : fail(`${what} has to be from ${from} to ${to}.`)

export function parseWhen(value: unknown, now: Date): When {
  const w = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  switch (w.type) {
    case 'once': {
      const at = String(w.at)
      const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ? new Date(at) : new Date(NaN)
      if (Number.isNaN(date.getTime())) return fail('at looks like 2026-12-31T21:30, in local time.')
      if (date <= now) return fail('That time has already passed.')
      return { type: 'once', at }
    }
    case 'hours': return { type: 'hours', every: whole(w.every, 1, 24, 'every') }
    case 'daily': clock(w.time); return { type: 'daily', time: String(w.time) }
    case 'weekly': {
      const days = Array.isArray(w.days) ? [...new Set(w.days.map(day => whole(day, 0, 6, 'A weekday')))].sort() : []
      if (!days.length) return fail('Choose at least one weekday, from 0 for Sunday to 6 for Saturday.')
      clock(w.time)
      return { type: 'weekly', days, time: String(w.time) }
    }
    case 'monthly': clock(w.time); return { type: 'monthly', day: whole(w.day, 1, 31, 'day'), time: String(w.time) }
    default: return fail('type is once, hours, daily, weekly or monthly.')
  }
}

/** The first time after a moment. Built from calendar days, so 9:00 stays 9:00 when the clocks change. */
export function nextAfter(when: When, after: Date): Date | undefined {
  if (when.type === 'once') {
    const at = new Date(when.at)
    return at > after ? at : undefined
  }
  if (when.type === 'hours') return new Date(after.getTime() + when.every * 3_600_000)
  const [hour, minute] = clock(when.time)
  for (let ahead = 0; ahead <= 62; ahead++) {
    const day = new Date(after.getFullYear(), after.getMonth(), after.getDate() + ahead, hour, minute)
    if (day <= after) continue
    if (when.type === 'daily') return day
    if (when.type === 'weekly' && when.days.includes(day.getDay())) return day
    if (when.type === 'monthly') {
      // The 31st means the last day in shorter months.
      const last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate()
      if (day.getDate() === Math.min(when.day, last)) return day
    }
  }
  return undefined
}

/** The most recent time that has come, starting from the one that was due. Older ones are dropped. */
export function latestDue(when: When, due: Date, now: Date): Date {
  let latest = due
  for (let i = 0; i < 10_000; i++) {
    const next = nextAfter(when, latest)
    if (!next || next > now) break
    latest = next
  }
  return latest
}

export function describeWhen(when: When, language: Language): string {
  const ko = language === 'ko', locale = ko ? 'ko' : 'en'
  const time = (text: string) => {
    const [hour, minute] = clock(text)
    return new Date(2026, 0, 1, hour, minute).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  }
  switch (when.type) {
    case 'once': return new Date(when.at).toLocaleString(locale, { month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })
    case 'hours': return ko ? `${when.every}시간마다` : when.every === 1 ? 'Every hour' : `Every ${when.every} hours`
    case 'daily': return `${ko ? '매일' : 'Every day'} ${time(when.time)}`
    case 'weekly': {
      if (when.days.length === 7) return describeWhen({ type: 'daily', time: when.time }, language)
      if (when.days.join() === '1,2,3,4,5') return `${ko ? '평일' : 'Weekdays'} ${time(when.time)}`
      // January 4, 2026 is a Sunday.
      const days = when.days.map(day => new Date(2026, 0, 4 + day).toLocaleDateString(locale, { weekday: when.days.length > 1 ? 'short' : 'long' })).join(ko ? '·' : ', ')
      return `${ko ? '매주' : 'Every'} ${days} ${time(when.time)}`
    }
    case 'monthly': return ko ? `매월 ${when.day}일 ${time(when.time)}` : `Day ${when.day} of every month, ${time(when.time)}`
  }
}
