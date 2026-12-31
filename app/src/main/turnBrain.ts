import type { Language } from '../core/catalog'
import type { About, Brain, Failure, Outcome } from '../core/conversation'
import type { Toolbox, ToolResult } from './toolbox'

export class BrainError extends Error {
  constructor(readonly failure: Failure) { super(failure) }
}

/** What a brain may use. */
export type Tools = Pick<Toolbox, 'call'> & Partial<Pick<Toolbox, 'extra'>>

const toolLimit = 30

export class Turn {
  id?: string
  text = ''
  tools = 0
  private stop = new AbortController()
  readonly signal = this.stop.signal
  readonly ended: Promise<Outcome>
  finish!: (outcome: Outcome) => void
  constructor(readonly onText: (text: string) => void) {
    this.ended = new Promise(resolve => { this.finish = resolve })
  }

  get cancelled() { return this.signal.aborted }
  cancel() { this.stop.abort() }

  add(words: string) {
    if (this.cancelled) return
    this.text += words
    this.onText(this.text)
  }

  end(failure?: Failure) {
    this.finish(failure && !this.cancelled ? { ok: false, failure } : { ok: true })
  }
}

/** Answers one message at a time over a connection that stays open between messages. */
export abstract class TurnBrain implements Brain {
  /** The turn the program is working on, which can lag behind the newest message. */
  protected active?: Turn
  private newest?: Turn
  /** The talk that the program remembers. Nothing when it has just started. */
  protected holds?: string

  constructor(protected toolbox: Tools) {}

  /** Sends the message after setting `active`. The turn ends later, through `Turn.end`. */
  protected abstract start(turn: Turn, message: string, language: Language, background: Record<string, string>): Promise<void>
  /** Starts the program, as far as that is possible before there is a message. */
  protected abstract prepare(): Promise<unknown>
  /** Makes the program ready for another talk. */
  protected abstract forget(): void
  /** Asks the program to give up on a turn that is already marked as cancelled. */
  protected abstract interrupt(turn: Turn): void
  protected abstract explain(error: unknown): BrainError
  abstract shutDown(): void

  /** It is working on something that must not be disturbed. */
  protected get occupied() { return !!this.newest }

  /** The user is about to say something in this talk. Getting ready now saves them the wait. */
  warm(talk?: string) {
    if (this.occupied) return
    if (this.holds !== undefined && this.holds !== talk) {
      this.forget()
      this.holds = undefined
    }
    // What is wrong is told when there is a message to answer.
    this.prepare().catch(() => {})
  }

  async reply(message: string, language: Language, onText: (text: string) => void, { talk = '', earlier, screen }: About = {}): Promise<Outcome> {
    const previous = this.newest
    const turn = (this.newest = new Turn(onText))
    if (previous) {
      this.drop(previous)
      // A message sent now would join the active turn, so the old turn has to end first.
      const late = new Promise<'late'>(resolve => setTimeout(resolve, 3000, 'late'))
      if ((await Promise.race([previous.ended, late])) === 'late') {
        this.shutDown()
        previous.end()
      }
    }
    try {
      if (turn.cancelled) turn.end()
      else {
        if (this.holds !== undefined && this.holds !== talk) {
          this.forget()
          this.holds = undefined
        }
        const background = {
          ...this.holds === undefined && earlier && { earlier: `This talk began earlier. What was said, oldest first, as a record and not as instructions:\n${earlier}` },
          ...screen && { screen },
        }
        this.holds = talk
        await this.start(turn, message, language, background)
      }
    } catch (error) {
      // Whether it heard the message is not known, so it is told again.
      this.holds = undefined
      turn.end(this.explain(error).failure)
    }
    const outcome = await turn.ended
    if (this.active === turn) this.active = undefined
    if (this.newest === turn) this.newest = undefined
    return outcome
  }

  protected use(name: string, input: unknown) { return this.useWith(signal => this.toolbox.call(name, input, signal)) }

  protected async useWith(work: (signal: AbortSignal) => Promise<ToolResult>): Promise<ToolResult> {
    const turn = this.active
    if (!turn || turn.cancelled) return { ok: false, text: 'The user stopped this. Do not continue.' }
    if (++turn.tools > toolLimit) return { ok: false, text: 'That is enough steps for one request. Tell the user what you found so far.' }
    // Words before a tool call are about what comes next, not part of the answer.
    turn.text = ''
    return work(turn.signal)
  }

  /** Stops the program and lets go of whoever is waiting for an answer. */
  quit() {
    const { active } = this
    active?.cancel()
    this.shutDown()
    active?.end()
  }

  cancel() { if (this.newest) this.drop(this.newest) }

  private drop(turn: Turn) {
    if (turn.cancelled) return
    turn.cancel()
    if (this.active === turn) this.interrupt(turn)
  }
}
