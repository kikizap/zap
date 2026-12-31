import type { ComputerMode } from './apps'
import type { BrainName } from './bridge'
import type { Language } from './catalog'
import type { Asking } from './consent'
import type { Retry, StepState } from './flow'
import type { MiniInput, MiniKind } from './miniapp'
import { nextAfter, type When } from './schedule'

export interface BoardStep {
  app: string
  title: string
  kind: MiniKind
  inputs: Record<string, string | number>
  on?: 'done' | 'failed' | 'always'
  retry?: Retry
  /** How far it is in the round under way. */
  state?: StepState
  tries?: number
}
export interface BoardRun { app: string; kind: MiniKind; schedule?: string; mark: string; ok: boolean; title: string; text: string; started: string }
export interface BoardRow {
  id: string
  title: string
  name?: string
  when: string
  time: When
  due?: string
  /** When a failed step is tried again. */
  next?: string
  state: 'waiting' | 'running' | 'retrying' | 'off'
  steps: BoardStep[]
  late: 'run' | 'skip'
  onlyChanges: boolean
  trusted: boolean
  /** Buys, sends or changes something, so it matters more than one that only reads. */
  acts: boolean
  /** The latest few, latest first. */
  runs: BoardRun[]
}
export interface BoardApp {
  id: string
  title: string
  summary: string
  kind: MiniKind
  version: string
  builtIn: boolean
  uses: string[]
  inputs: (Omit<MiniInput, 'label' | 'names'> & { label: string; names?: Record<string, string> })[]
  /** Can buy, send or delete on websites. */
  changes: boolean
  repeats: boolean
  /** What it does at most when it need not ask. Missing if it always has to. */
  limit?: string
  /** Works in the user's name on its sites. */
  signedIn: boolean
  /** Can be tried without anything lasting happening. */
  practice: boolean
  /** Where it can sign in by itself, and whether it has an account for that. */
  account?: { service: string; state: 'none' | 'ready' | 'refused' }
}
export interface BoardSettings {
  brain?: BrainName
  brains: BrainName[]
  language: Language
  /** Missing where Zap cannot use other apps. */
  computer?: ComputerMode
  asking: Asking
  stayAwake: boolean
  /** Missing in development. */
  openAtLogin?: boolean
  /** There are things the user always allows. */
  trusts: boolean
  version: string
  /** A newer version that only needs a restart. */
  update?: string
}
/** An account as the window sees it: without the password. */
export interface AccountView {
  id: string
  service: string
  tag: string
  user: string
  /** There is a password, so Zap can sign in again by itself. */
  saved: boolean
  refused: boolean
  /** Missing for apps, where only mini-apps sign in. */
  direct?: boolean
  apps: { app: string; title: string; on: boolean }[]
  log: { what: string; ok: boolean; at: string }[]
}
export interface BoardState { accounts: AccountView[]; settings: BoardSettings; /** Everything still in the history, latest first. */ runs: BoardRun[]; language: Language; rows: BoardRow[]; apps: BoardApp[]; problems: { id: string; message: string }[] }
export type BoardAction = 'on' | 'off' | 'run' | 'stop' | 'remove'
export interface BoardBridge {
  state(): Promise<BoardState>
  onState(listener: (state: BoardState) => void): void
  act(id: string, action: BoardAction): void
  /** Saves a new workflow, or changes one. `text` is its id, or why not. */
  save(id: string | undefined, flow: object): Promise<{ ok: boolean; text: string }>
  saveAccount(account: { id?: string; service: string; tag: string; user: string; password: string }): Promise<{ ok: boolean; text: string }>
  account(id: string, action: 'remove' | 'open'): void
  /** Who may use an account. `direct` is for what the user asks Zap directly. */
  allow(id: string, who: 'direct' | { app: string }, on: boolean): void
  /** Runs a mini-app and shows it in the talk. Without inputs it is a practice run, where there is one. */
  runApp(app: string, inputs?: Record<string, string | number>): void
  set(name: 'brain' | 'language' | 'computer' | 'asking' | 'stayAwake' | 'openAtLogin', value: string | boolean): void
  tell(what: 'folder' | 'reload' | 'browser' | 'browserMenu' | 'forget' | 'update'): void
  /** Whether any of the window can be seen. */
  seen(on: boolean): void
  /** The user wants to say something. */
  onTalkTo(listener: () => void): void
  /** The user pressed a notification about a run of a workflow. */
  onShowRun(listener: (id: string, started: string) => void): void
}

/** The two biggest units until a time, such as 4d 1h. */
export function countdown(ms: number, language: Language): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000))
  const parts = [[Math.floor(minutes / 1440), 'd', '일'], [Math.floor(minutes / 60) % 24, 'h', '시간'], [minutes % 60, 'm', '분']] as const
  const first = parts.findIndex(([n]) => n > 0)
  if (first < 0) return language === 'ko' ? '1분' : '1m'
  return parts.slice(first, first + 2).filter(([n]) => n > 0).map(([n, en, ko]) => `${n}${language === 'ko' ? ko : en}`).join(' ')
}

export interface WeekItem {
  /** The workflow. Missing for what the user ran by hand. */
  id?: string
  state: 'soon' | 'running' | 'retrying' | 'done' | 'failed'
  /** Missing today and later for one that runs every few hours, which gets one entry a day. */
  at?: string
  /** How each step ended that day, in the order of the steps. */
  runs: BoardRun[]
}
export interface Weeks {
  /** Whole weeks, each from Sunday to Saturday. */
  days: { date: Date; items: WeekItem[] }[]
  /** Where today is among the days. */
  today: number
  /** What the user looks forward to: the next one that acts, or else simply the next one. */
  star?: { id: string; at: string; /** Missing when it is after the last week. */ day?: number }
}
/** The run that says how it went: the one that went wrong, or else the first step, since what follows is mostly an alert about it. */
export const telling = ({ runs }: Pick<WeekItem, 'runs'>) => runs.find(run => !run.ok) ?? runs[0]

/** Whether the latest round went wrong, also when a later step, such as an alert about it, went well. */
export const wentWrong = (row: Pick<BoardRow, 'state' | 'steps' | 'runs'>) =>
  row.state !== 'running' && (row.steps.some(step => step.state) ? row.steps.some(step => step.state === 'failed') : !!row.runs[0] && !row.runs[0].ok)

/** The week that today is in, with some weeks before and after it. */
export function weeksOf(rows: Pick<BoardRow, 'id' | 'time' | 'due' | 'next' | 'state' | 'acts'>[], runs: BoardRun[], now: Date, back = 0, ahead = 1): Weeks {
  const today = back * 7 + now.getDay(), midnight = (day: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - today + day), count = (back + 1 + ahead) * 7
  const days = Array.from({ length: count }, (_, n) => ({ date: midnight(n), items: [] as WeekItem[] })), end = midnight(count)
  const dayOf = (at: Date) => days.findLastIndex(({ date }) => date <= at)
  const rowOf = new Map(rows.map(row => [row.id, row])), rounds = new Map<string, { day: number; id?: string; runs: BoardRun[] }>()
  for (const [n, run] of runs.entries()) {
    const day = dayOf(new Date(run.started)), key = `${day} ${run.schedule ?? `#${n}`}`, round = rounds.get(key) ?? { day, id: run.schedule, runs: [] }
    // What counts is how each step ended that day, so one that worked when it was tried again went well.
    if (day >= 0 && !round.runs.some(({ app }) => app === run.app)) round.runs.unshift(run)
    if (day >= 0) rounds.set(key, round)
  }
  const ofToday = (id: string) => rounds.get(`${today} ${id}`)?.runs ?? [], isLater = (next?: string) => !!next && dayOf(new Date(next)) > today
  for (const { day, id, runs } of rounds.values()) {
    const row = id === undefined ? undefined : rowOf.get(id)
    if (day === today && (row?.state === 'running' || (row?.state === 'retrying' && !isLater(row.next)))) continue
    days[day]!.items.push({ id, state: runs.every(({ ok }) => ok) ? 'done' : 'failed', at: day === today && row?.time.type === 'hours' ? undefined : telling({ runs })!.started, runs })
  }
  for (const { id, time, state, due, next } of rows) {
    // One that is due but has not started yet still belongs to today.
    const add = (item: WeekItem) => { const at = new Date(item.at!); if (at < end) days[Math.max(today, dayOf(at))]!.items.push(item) }
    if (state === 'running') add({ id, state, at: now.toISOString(), runs: ofToday(id) })
    else if (state === 'retrying' && next) add({ id, state, at: next, runs: ofToday(id) })
    if (state === 'off' || !due) continue
    let at: Date | undefined = new Date(due)
    if (time.type === 'hours') {
      for (const [n, { items }] of days.entries()) if (n >= Math.max(today, dayOf(at)) && at < end && !items.some(item => item.id === id)) items.push({ id, state: 'soon', runs: [] })
    } else for (; at && at < end; at = nextAfter(time, at)) if (state !== 'retrying' || at.toISOString() !== next) add({ id, state: 'soon', at: at.toISOString(), runs: [] })
  }
  for (const { items } of days) items.sort((a, b) => (a.at ?? '9').localeCompare(b.at ?? '9'))
  const coming = rows.flatMap(({ id, state, next, due, acts }) => { const at = state === 'off' || state === 'running' ? undefined : next ?? due; return at ? [{ id, at, acts }] : [] }).sort((a, b) => a.at.localeCompare(b.at))
  const first = coming.find(({ acts }) => acts) ?? coming[0]
  return { days, today, star: first && { id: first.id, at: first.at, day: new Date(first.at) < end ? Math.max(today, dayOf(new Date(first.at))) : undefined } }
}
