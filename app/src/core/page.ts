import type { Language } from './catalog'
import type { PageElement } from './guard'

export interface Rect { x: number; y: number; width: number; height: number }

export interface LocalElement extends Omit<PageElement, 'ref'> {
  value?: string
  options?: string[]
  on?: boolean
  disabled?: boolean
}

/** One frame as its own script sees it. */
export interface LocalView {
  title: string
  text: string
  left: number
  width: number
  height: number
  above: number
  below: number
  elements: (LocalElement & { box: Rect; shown: boolean })[]
}

/** The page as a brain sees it: every frame joined together, plus a picture. */
export interface PageView {
  url: string
  title: string
  text: string
  /** Characters of text after this part. */
  left: number
  /** Pixels hidden above and below the visible part. */
  above: number
  below: number
  elements: (LocalElement & { ref: number; shown: boolean })[]
  tabs: { id: number; title: string; url: string; current: boolean }[]
  /** A JPEG data address of the visible part, with element numbers drawn on it. */
  picture?: string
  width: number
  height: number
  /** Something on the page comes from a site Zap may not see, and was left out. */
  covered?: boolean
}

/** What the browser window's own toolbar shows. */
export interface ToolbarState {
  language: Language
  tabs: { id: number; title: string; current: boolean }[]
  url: string
  loading: boolean
  back: boolean
  forward: boolean
  /** The user is marking a part of the page. */
  picking: boolean
  /** The page is one of the user's bookmarks. */
  marked: boolean
}

export type ToolbarAction =
  | { do: 'go'; to: string }
  | { do: 'back' | 'forward' | 'reload' | 'new' | 'pick' | 'mark' | 'library' }
  | { do: 'show' | 'close'; tab: number }
  | { do: 'menu'; name: 'site' | 'downloads' }

export interface ToolbarBridge {
  act(action: ToolbarAction): void
  onState(listener: (state: ToolbarState) => void): void
}
