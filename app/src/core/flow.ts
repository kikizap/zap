import type { Language } from './catalog'

/** Try a failed step again after `every` minutes, for up to `hours` after it first ran. */
export interface Retry { every: number; hours: number }
/** What happens after the first step of a schedule. `on` is about how that first step went. */
export interface Step { app: string; inputs: Record<string, string | number>; on: 'done' | 'failed' | 'always'; retry?: Retry }

export type StepState = 'waiting' | 'running' | 'retrying' | 'done' | 'failed' | 'skipped'
export interface StepProgress { state: StepState; tries: number; text?: string; /** When it first ran. */ since?: string }
/** A round that is under way. Saved, so it goes on after Zap was closed. */
export interface Progress {
  started: string
  /** The step at work or next in line. 0 is the schedule's own mini-app. */
  at: number
  steps: StepProgress[]
  /** When to try again. Missing while a step is at work. */
  next?: string
  /** The reason for failing that the user has already been told. */
  told?: string
}

export class FlowError extends Error {}
const whole = (value: unknown, from: number, to: number, what: string) => {
  if (!Number.isInteger(value) || (value as number) < from || (value as number) > to) throw new FlowError(`${what} has to be from ${from} to ${to}.`)
  return value as number
}

export function parseRetry(value: unknown): Retry | undefined {
  if (value === undefined || value === null) return
  const { every_minutes, for_hours } = value as Record<string, unknown>
  const retry = { every: whole(every_minutes, 10, 1440, 'every_minutes'), hours: whole(for_hours, 1, 144, 'for_hours') }
  if (retry.every > retry.hours * 60) throw new FlowError('for_hours is shorter than every_minutes, so it would never try again.')
  return retry
}

/** When to try again, or nothing once the time is up. */
export function nextTry(retry: Retry | undefined, since: Date, now: Date): Date | undefined {
  if (!retry) return
  const next = new Date(now.getTime() + retry.every * 60_000)
  return next.getTime() <= since.getTime() + retry.hours * 3_600_000 ? next : undefined
}

/** Two failures with the same words but another time or amount are the same reason. */
export const reasonOf = (text: string) => text.replace(/[\d,.:]+/g, '#').trim()

/** Puts the result of the first step where a later step asks for it. */
export const fillIn = (inputs: Step['inputs'], result: string): Step['inputs'] =>
  Object.fromEntries(Object.entries(inputs).map(([name, value]) => [name, typeof value === 'string' ? value.replaceAll('{result}', () => result) : value]))

export function describeRetry({ every, hours }: Retry, language: Language): string {
  const ko = language === 'ko'
  const span = (minutes: number) => minutes % 1440 === 0 ? (ko ? `${minutes / 1440}일` : `${minutes / 1440}d`) : minutes % 60 === 0 ? (ko ? `${minutes / 60}시간` : `${minutes / 60}h`) : (ko ? `${minutes}분` : `${minutes}m`)
  return ko ? `실패하면 ${span(every)}마다 다시, 최대 ${span(hours * 60)}` : `if it fails, again every ${span(every)} for up to ${span(hours * 60)}`
}
