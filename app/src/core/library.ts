import type { Language } from './catalog'

/** A page that was opened. `byZap` when Zap went there rather than the user. */
export interface Visit { url: string; title: string; at: number; byZap: boolean }
export interface Bookmark { url: string; title: string; at: number }

export interface LibraryState { language: Language; visits: readonly Visit[]; bookmarks: readonly Bookmark[] }
export const spans = ['hour', 'day', 'all'] as const
export type Span = (typeof spans)[number]
export type LibraryAction =
  | { do: 'open'; url: string }
  | { do: 'forget'; at: number; url: string }
  | { do: 'unmark'; url: string }
  | { do: 'clear'; span: Span }

export interface LibraryBridge {
  state(): Promise<LibraryState>
  onState(listener: (state: LibraryState) => void): void
  act(action: LibraryAction): void
}

export const keepDays = 90
const day = 24 * 60 * 60_000
export const fresh = (visit: Visit, now = Date.now()) => typeof visit.url === 'string' && typeof visit.title === 'string' && visit.at > now - keepDays * day

/** Loading the same page again only moves it up. */
export function withVisit(visits: readonly Visit[], visit: Visit): Visit[] {
  const [last, ...rest] = visits
  return last?.url === visit.url ? [{ ...visit, title: visit.title || last.title, byZap: last.byZap && visit.byZap }, ...rest] : [visit, ...visits]
}

/** Every word has to appear in the title or the address. For an AI, which also tries similar words, any will do. */
export function matching<Item extends { url: string; title: string }>(items: readonly Item[], query: string, any = false): Item[] {
  const words = query.toLowerCase().normalize('NFC').split(/\s+/).filter(Boolean)
  return items.filter(({ url, title }) => {
    const text = `${title} ${readable(url)}`.toLowerCase().normalize('NFC')
    const found = (word: string) => text.includes(word)
    return any && words.length ? words.some(found) : words.every(found)
  })
}

export function without(visits: readonly Visit[], span: Span, now = Date.now()): Visit[] {
  return span === 'all' ? [] : visits.filter(visit => visit.at < now - (span === 'hour' ? day / 24 : day))
}

export function readable(url: string): string {
  try { return decodeURI(url) } catch { return url }
}

/** An address can carry sign-in keys, which an AI has no use for. */
export function plainAddress(address: string): string {
  try {
    const url = new URL(address)
    url.hash = ''
    for (const [name, value] of [...url.searchParams]) {
      if (/token|code|key|secret|session|sid|auth|sig|pass|state|nonce|ticket|email|phone/i.test(name) || /^[\w.~+/=-]{24,}$/.test(value)) url.searchParams.delete(name)
    }
    return readable(url.href).slice(0, 300)
  } catch { return '' }
}
