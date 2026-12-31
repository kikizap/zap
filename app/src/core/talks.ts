import type { Activity, Question } from './bridge'
import { failures, type About, type Failure, type Outcome } from './conversation'

/** One thing that was said. */
export interface Line {
  from: 'me' | 'zap'
  text: string
  at: string
  /** Why there is no answer. */
  failure?: Failure
  /** A mini-app that did not work. Its text says why. */
  failed?: true
  /** The user stopped it. */
  stopped?: true
  /** The workflows that were made on the way. */
  made?: string[]
}
/** Lines between two silences. Oldest line first. */
export interface Talk { id: string; name: string; lines: Line[] }

/** What the speech bubble and the dashboard show. Both show the same talk. */
export interface TalkView {
  /** Missing for a new talk, in which nothing has been said yet. */
  id?: string
  name?: string
  lines: Line[]
  working: boolean
  /** As much of the answer as there is. */
  answer: string
  /** What Zap did for this answer so far. The last one is under way. */
  steps: Activity[]
  question?: Question
  /** The talk before this new one. `late` means that it ended by itself. */
  back?: { id: string; name: string; at: string; late: boolean }
  /** Latest first. */
  talks: { id: string; name: string; at: string; last: string }[]
}

export type TalkAct = 'stop' | 'new' | 'resume' | 'open' | 'remove' | 'undo'

export interface TalksHost {
  now(): Date
  id(): string
  answer(message: string, about: About, onText: (text: string) => void): Promise<Outcome>
  cancel(): void
  save(talks: Talk[]): void
  changed(): void
  typing(text: string): void
  /** The ids of all workflows. */
  flows(): string[]
}

/** After this long without a word, the next one starts a new talk. */
export const silence = 60 * 60_000
const mostTalks = 200, mostLines = 400, mostSteps = 30

const lastOf = (talk: Talk) => talk.lines.at(-1)
const timeOf = (talk: Talk) => lastOf(talk)?.at ?? ''
const isText = (value: unknown): value is string => typeof value === 'string'
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value))

/** Takes from a file only what makes sense. */
export function readTalks(saved: unknown): Talk[] {
  if (!Array.isArray(saved)) return []
  return saved.flatMap((talk): Talk[] => {
    if (!isText(talk?.id) || !isText(talk.name) || !Array.isArray(talk.lines)) return []
    const lines = talk.lines.filter((line: Partial<Line> | null) => (line?.from === 'me' || line?.from === 'zap') && isText(line.text) && isTime(line.at)).map((line: Line): Line => ({
      from: line.from, text: line.text, at: line.at,
      ...failures.includes(line.failure!) && { failure: line.failure }, ...line.failed && { failed: true as const }, ...line.stopped && { stopped: true as const },
      ...Array.isArray(line.made) && { made: line.made.filter(isText) },
    }))
    return lines.length ? [{ id: talk.id, name: talk.name, lines }] : []
  }).sort((a, b) => timeOf(b).localeCompare(timeOf(a)))
}

/** The end of a talk in plain words, for a program that has not been part of it. */
export function retell({ lines }: Talk, most = 8000): string {
  const told: string[] = []
  let left = most
  for (const line of [...lines].reverse()) {
    const words = line.text.length > 2000 ? `${line.text.slice(0, 2000)} …` : line.text
    const row = line.from === 'me' ? `User: ${words}` : line.stopped ? 'Zap: (stopped by the user)' : line.failure ? 'Zap: (could not answer)' : `Zap: ${words}`
    if ((left -= row.length) < 0) break
    told.unshift(row)
  }
  return told.join('\n')
}

const nameOf = (words: string) => {
  const line = words.trim().split('\n')[0]!.replace(/\s+/g, ' ').trim()
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line
}

/** Everything the user and Zap said to each other, wherever it was said. */
export class Talks {
  private list: Talk[]
  private current?: Talk
  private before?: { id: string; late: boolean }
  private gone?: { talk: Talk; at: number; open: boolean }
  /** Goes up whenever earlier work stops counting, so late answers are ignored. */
  private round = 0
  private answer = ''
  private steps: Activity[] = []
  private question?: Question
  /** When an old talk was opened again. */
  private opened = 0
  working = false

  constructor(private host: TalksHost, saved: unknown) {
    this.list = readTalks(saved)
    const last = this.list[0]
    if (last && this.isOver(last)) this.before = { id: last.id, late: true }
    else this.current = last
  }

  private isOver(talk: Talk) { return this.host.now().getTime() - Math.max(this.opened, Date.parse(timeOf(talk))) >= silence }

  get view(): TalkView {
    const { current, working, answer, steps, question, before, list } = this, earlier = before && list.find(({ id }) => id === before.id)
    return {
      id: current?.id, name: current?.name, lines: current?.lines ?? [], working, answer, steps, question,
      back: earlier && { id: earlier.id, name: earlier.name, at: timeOf(earlier), late: before!.late },
      talks: list.map(talk => ({ id: talk.id, name: talk.name, at: timeOf(talk), last: talk.lines.findLast(({ from, text }) => from === 'zap' && text)?.text.slice(0, 200) ?? '' })),
    }
  }

  /** Something has to be finished or answered first. */
  private get busy() { return this.working || !!this.question }

  async send(message: string, screen?: string) {
    const text = message.trim()
    if (!text) return
    await this.work(text, async (about, onText) => {
      let words = ''
      const outcome = await this.host.answer(text, { ...about, screen }, partial => { words = partial; onText(partial) }).catch((): Outcome => ({ ok: false, failure: 'brainUnavailable' }))
      return outcome.ok && words ? { text: words } : { text: '', failure: outcome.ok ? 'brainUnavailable' : outcome.failure }
    })
  }

  /** Does something other than asking the brain, and shows its result the same way. */
  async perform(title: string, run: () => Promise<{ ok: boolean; text: string }>) {
    await this.work(title, async () => {
      const { ok, text } = await run().catch(() => ({ ok: false, text: '' }))
      return text ? { text, ...!ok && { failed: true as const } } : { text: '', failure: 'brainUnavailable' }
    })
  }

  private async work(asked: string, run: (about: About, onText: (text: string) => void) => Promise<Omit<Line, 'from' | 'at'>>) {
    // A new message takes the place of one that is still being answered.
    this.halt()
    const talk = (this.current ??= this.begin(asked)), earlier = retell(talk), flows = this.host.flows(), { round } = this
    this.before = undefined
    this.working = true
    this.answer = ''
    this.steps = []
    this.add(talk, { from: 'me', text: asked })
    const line = await run({ talk: talk.id, earlier }, text => {
      if (round !== this.round) return
      this.answer = text
      this.host.typing(text)
    })
    if (round !== this.round) return
    const made = this.host.flows().filter(id => !flows.includes(id))
    this.working = false
    this.add(talk, { from: 'zap', ...line, ...made.length && { made } })
  }

  private begin(words: string): Talk {
    const talk = { id: this.host.id(), name: nameOf(words), lines: [] }
    this.list.unshift(talk)
    this.list.splice(mostTalks)
    return talk
  }

  private add(talk: Talk, line: Omit<Line, 'at'>) {
    talk.lines.push({ ...line, at: this.host.now().toISOString() })
    talk.lines.splice(0, talk.lines.length - mostLines)
    // The latest one comes first.
    this.list = [talk, ...this.list.filter(other => other !== talk)]
    this.host.save(this.list)
    this.host.changed()
  }

  private halt() {
    this.round++
    if (this.working) this.host.cancel()
    this.working = false
  }

  stop() {
    if (!this.working) return
    this.halt()
    this.add(this.current!, { from: 'zap', text: '', stopped: true })
  }

  /** Zap does something on the way to the answer. */
  note(activity: Activity) {
    const last = this.steps.at(-1)
    if (!this.working || (last?.doing === activity.doing && last.host === activity.host)) return
    this.steps = [...this.steps, activity].slice(-mostSteps)
    this.host.changed()
  }

  ask(question: Question | undefined) {
    this.question = question
    this.host.changed()
  }

  /** Starts a new talk. The one before stays one press away. */
  fresh() {
    if (this.busy || !this.current) return
    this.before = { id: this.current.id, late: false }
    this.current = undefined
    this.host.changed()
  }

  resume() { if (this.before) this.open(this.before.id) }

  open(id: string) {
    const talk = this.list.find(talk => talk.id === id)
    if (this.busy || !talk) return
    this.current = talk
    this.before = undefined
    // It would end again at once, because nobody has said a word in it for so long.
    this.opened = this.host.now().getTime()
    this.host.changed()
  }
  /** Ends the talk after a long silence. What is on screen is always the talk that goes on, so this must not wait for the next message. */
  rest() {
    const { current } = this
    if (!current || this.busy || !this.isOver(current)) return
    this.before = { id: current.id, late: true }
    this.current = undefined
    this.host.changed()
  }

  remove(id: string) {
    const at = this.list.findIndex(talk => talk.id === id), talk = this.list[at]
    if (!talk || (this.busy && talk === this.current)) return
    this.gone = { talk, at, open: talk === this.current }
    this.list = this.list.filter(other => other !== talk)
    if (talk === this.current) this.current = undefined
    this.host.save(this.list)
    this.host.changed()
  }

  undo() {
    if (!this.gone) return
    const { talk, at, open } = this.gone
    this.gone = undefined
    this.list = this.list.toSpliced(at, 0, talk)
    if (open && !this.current && !this.busy) this.current = talk
    this.host.save(this.list)
    this.host.changed()
  }
}
