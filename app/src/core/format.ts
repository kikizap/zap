/** A run of words in an answer. `url` is always http(s). */
export interface Span { text: string; bold?: true; code?: true; url?: string }
/** One line of an answer. `gap` means that there was an empty line before it. */
export interface Block { kind: 'text' | 'title' | 'item'; mark?: string; inner?: true; gap?: true; spans: Span[] }

const token = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)|(https?:\/\/[^\s<>"`\u0080-\uffff]+)/g

function hostOf(url: string) {
  try { return new URL(url).host.replace(/^www\./, '') } catch { return undefined }
}

/** The words of a link never hide where it goes: the site is named unless they already say it. */
function link(words: string, url: string): Span {
  const host = hostOf(url)
  if (!host) return { text: words }
  const text = words.replace(/\*\*|`/g, '')
  return { text: text.toLowerCase() === host ? host : `${text} (${host})`, url }
}

function inline(words: string, bold?: true): Span[] {
  const spans: Span[] = []
  const add = (text: string) => { if (text) spans.push(bold ? { text, bold } : { text }) }
  let from = 0
  for (const match of words.matchAll(token)) {
    const [all, code, strong, label, target, bare] = match
    add(words.slice(from, match.index))
    from = match.index + all.length
    if (code) spans.push({ text: code, code: true })
    else if (strong) spans.push(...inline(strong, true))
    else if (label && target) spans.push(link(label, target))
    else if (bare) {
      const url = bare.replace(/[.,;:!?)\]'*]+$/, '')
      const host = hostOf(url)
      if (host) spans.push({ text: host, url })
      else add(url)
      add(bare.slice(url.length))
    }
  }
  const rest = words.slice(from)
  // While an answer is still arriving, bold words may not have their end yet.
  const open = bold ? -1 : rest.indexOf('**')
  if (open < 0) add(rest)
  else {
    add(rest.slice(0, open))
    if (rest.slice(open + 2)) spans.push({ text: rest.slice(open + 2), bold: true })
  }
  return spans
}

/** Reads the little Markdown that AI programs write. Anything else stays as it was written. */
export function format(answer: string): Block[] {
  const blocks: Block[] = []
  let gap = false
  for (const line of answer.split(/\r?\n/)) {
    if (!line.trim() || /^\s*(```.*|[-*_]{3,}|\|?[\s:|-]*-{3}[\s:|-]*\|?)\s*$/.test(line)) { gap = blocks.length > 0; continue }
    const title = /^\s*#{1,6}\s+(.+?)\s*#*$/.exec(line)
    const item = /^(\s*)([-*•]|\d{1,3}[.)])\s+(.+)$/.exec(line)
    const row = /^\s*\|(.+)\|\s*$/.exec(line)
    const block: Block = title ? { kind: 'title', spans: inline(title[1]!) }
      : item ? { kind: 'item', mark: /\d/.test(item[2]!) ? item[2]! : '•', ...(item[1]!.length > 1 && { inner: true as const }), spans: inline(item[3]!) }
      : row ? { kind: 'item', mark: '•', spans: inline(row[1]!.split('|').map(cell => cell.trim()).filter(Boolean).join(' · ')) }
      : { kind: 'text', spans: inline(line.replace(/^\s*>\s?/, '').trim()) }
    if (gap) block.gap = true
    gap = false
    blocks.push(block)
  }
  return blocks
}

/** For places that show only words, such as notifications. */
export function plain(answer: string): string {
  return format(answer).map(({ mark, spans }) => (mark ? `${mark} ` : '') + spans.map(({ text }) => text).join('')).join('\n')
}

/** For a messenger: no marks, but with the empty lines and the full address of every link. */
export function message(answer: string): string {
  return format(answer).map(({ mark, inner, gap, spans }) => (gap ? '\n' : '') + (inner ? '  ' : '') + (mark ? `${mark} ` : '')
    + spans.map(({ text, url }) => (url ? `${text === hostOf(url) ? '' : `${text.replace(/ \([^()]*\)$/, '')} `}${url}` : text)).join('')).join('\n')
}

/** A mini-app may hand over raw data. Nobody wants to read that, so it becomes a list. */
export function readable(result: string): string {
  if (!/^\s*[[{]/.test(result)) return result
  let data: unknown
  try { data = JSON.parse(result) } catch { return result }
  const lines: string[] = []
  const short = (value: unknown) => String(value ?? '–').replace(/\s+/g, ' ').trim().slice(0, 200)
  const write = (value: unknown, name: string, depth: number, listed = false) => {
    if (lines.length >= 40) return
    const start = `${depth ? '  ' : ''}- ${name ? `**${name.replace(/[*`]/g, '')}** ` : ''}`
    if (value === null || typeof value !== 'object') { lines.push(start + short(value)); return }
    const parts = Object.entries(value), many = Array.isArray(value)
    if (parts.every(([, part]) => part === null || typeof part !== 'object') && (depth || name || many || listed)) {
      lines.push(start + (parts.map(([key, part]) => (many ? short(part) : `${key}: ${short(part)}`)).join(many ? ', ' : ' · ') || '–'))
      return
    }
    if (name) lines.push(start.trimEnd())
    for (const [key, part] of parts) write(part, many ? '' : key, name ? depth + 1 : depth, many)
  }
  write(data, '', 0)
  return lines.join('\n') || '–'
}

/** A sentence or two can be shown large. */
export const isBrief = (blocks: Block[]) => blocks.length <= 2 && blocks.every(({ kind }) => kind === 'text')
  && blocks.reduce((sum, { spans }) => sum + spans.reduce((all, { text }) => all + text.length, 0), 0) <= 70
