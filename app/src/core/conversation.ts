import type { Language } from './catalog'

export const failures = [
  'codexMissing', 'codexSignedOut', 'codexLimit', 'codexUnavailable',
  'claudeMissing', 'claudeSignedOut', 'claudeLimit', 'claudeUnavailable', 'noBrain', 'brainUnavailable',
] as const
export type Failure = (typeof failures)[number]
export type Outcome = { ok: true } | { ok: false; failure: Failure }

/** What goes along with a message. */
export interface About {
  /** The talk it belongs to. A program remembers one talk at a time. */
  talk?: string
  /** What was said before, for a program that does not remember this talk. */
  earlier?: string
  /** What the user is looking at in the dashboard. */
  screen?: string
}

/** Produces answers. Swappable: Codex or Claude Code today, another provider later. */
export interface Brain {
  /** Calls `onText` with the full text so far, then resolves once the answer ends. */
  reply(message: string, language: Language, onText: (text: string) => void, about?: About): Promise<Outcome>
  cancel(): void
}
