import type { Language } from './catalog'
import type { Act } from './consent'
import type { Look } from './look'
import type { MiniKind } from './miniapp'
import type { TalkAct, TalkView } from './talks'

export const brainNames = ['codex', 'claude'] as const
export type BrainName = (typeof brainNames)[number]

export interface Settings {
  language: Language
  /** The programs installed on this computer. */
  brains: BrainName[]
  /** Who answers. Missing until the user picks, when there is more than one. */
  brain?: BrainName
}

/** What Zap is doing right now. `host` is a website, or for `acting` a few words about the step. */
export interface Activity { doing: 'opening' | 'reading' | 'clicking' | 'typing' | 'acting' | 'waiting'; host: string }
/** Something only the user can decide. `name` comes from the page and `text` from the brain.
 * `remember` names what an "always" would cover. Without it the user is asked every time. */
export interface Question { doing: 'clicking' | 'sending' | 'using' | 'acting' | 'installing' | 'scheduling' | 'late' | 'saving' | 'viewing' | 'downloading' | 'uploading' | 'recalling' | 'handing' | 'checking' | 'sharing' | 'folder' | 'account'; name: string; text?: string; host: string; remember?: string
  /** What saying yes would do. Zap does not ask about what the user asked for. Without it, it is always their decision. */
  act?: Act
  /** For money: the amount on the page. */
  price?: string
  /** Who gets something. They have to be in the user's own words. */
  to?: string[]
  /** For `recalling`: how far back. */
  days?: number
  /** For `scheduling`: the mini-apps in their order. */
  plan?: { app: string; kind: MiniKind; title: string; note: string }[]
  /** For `sharing`: the folder and site that an "always" would cover. */
  folder?: string; site?: string }
/** `always` counts only for questions that offer it. */
export type Decision = 'always' | 'once' | 'no'

/** The talk with Zap, for every window that shows it. */
export interface TalkBridge {
  talk(): Promise<TalkView>
  onTalk(listener: (view: TalkView) => void): void
  /** More of the answer has arrived. */
  onTyping(listener: (text: string) => void): void
  /** `look` is what the user has on screen in the dashboard. */
  send(message: string, look?: Look): void
  act(what: TalkAct, id?: string): void
  /** There are words that were not sent yet, so the talk on screen must stay. */
  drafting(on: boolean): void
  decide(decision: Decision): void
  /** Opens a link from an answer in Zap's browser. */
  openLink(url: string): void
  /** A small picture of the page Zap is working on, or nothing to take it away. */
  onPeek(listener: (picture: string | undefined) => void): void
  /** Opens the browser window at full size. */
  openBrowser(): void
}

/** Everything else the speech bubble may ask of the main process. */
export interface Bridge {
  settings(): Promise<Settings>
  onSettings(listener: (settings: Settings) => void): void
  onOpen(listener: () => void): void
  /** Whether Zap is here. While the dashboard is on screen he is in there. */
  onHere(listener: (here: boolean) => void): void
  /** Shows the result of something that ran by itself. */
  onResult(listener: (result: { title: string; ok: boolean; text: string }) => void): void
  /** How many results of schedules the user has not opened yet. */
  onNews(listener: (count: number) => void): void
  /** Shows the newest of them. */
  openNews(): void
  choose(brain: BrainName): void
  /** Opens Zap's settings menu at the pointer. */
  openMenu(): void
  /** Opens the window with the workflows and mini-apps. */
  openAutomations(): void
  setSolid(solid: boolean): void
  setOpen(open: boolean): void
  drag(step: 'start' | 'move' | 'end'): void
}
