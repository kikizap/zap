import { text, type TextKey } from '../core/catalog'
import { matching, spans, type LibraryBridge, type LibraryState, type Visit } from '../core/library'

declare global { interface Window { zapLibrary: LibraryBridge } }

const bridge = window.zapLibrary
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const list = find('list'), search = find<HTMLInputElement>('search')
const shelves = ['visits', 'bookmarks'] as const
const names: Record<string, TextKey> = { visits: 'history', bookmarks: 'bookmarks', hour: 'clearHour', day: 'clearDay', all: 'clearAll' }
/** Enough to look through. Searching reaches the rest. */
const most = 300

let state: LibraryState = await bridge.state()
let shelf: (typeof shelves)[number] = 'visits'

function make<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, words = '', className = '') {
  const el = document.createElement(tag)
  el.textContent = words
  if (className) el.className = className
  return el
}
const host = (url: string) => { try { return new URL(url).host } catch { return url } }

function row(item: { url: string; title: string; at: number }, visit?: Visit) {
  const el = make('div', '', 'row'), open = make('button', '', 'open'), gone = make('button', '×', 'gone'), words = make('span')
  words.append(make('b', item.title || item.url), make('small', host(item.url)))
  if (visit) open.append(make('time', new Date(item.at).toLocaleTimeString(state.language, { hour: '2-digit', minute: '2-digit', hour12: false })))
  open.append(words)
  if (visit?.byZap) open.append(make('span', text('byZap', state.language), 'zap'))
  open.title = item.url
  open.addEventListener('click', () => bridge.act({ do: 'open', url: item.url }))
  gone.setAttribute('aria-label', `${text('removeItem', state.language)}: ${item.title || item.url}`)
  gone.addEventListener('click', () => bridge.act(visit ? { do: 'forget', at: item.at, url: item.url } : { do: 'unmark', url: item.url }))
  el.append(open, gone)
  return el
}

function render() {
  const { language } = state, say = (key: TextKey) => text(key, language)
  document.documentElement.lang = language
  for (const [id, key] of Object.entries(names)) find(id).textContent = say(key)
  for (const id of shelves) find(id).setAttribute('aria-selected', String(id === shelf))
  search.placeholder = say('findPage')
  search.setAttribute('aria-label', say('findPage'))
  find('foot').hidden = shelf !== 'visits' || !state.visits.length
  find('note').textContent = say('historyNote')
  list.className = shelf
  const rows: HTMLElement[] = []
  if (shelf === 'bookmarks') rows.push(...matching(state.bookmarks, search.value).slice(0, most).map(mark => row(mark)))
  else {
    let day = ''
    for (const visit of matching(state.visits, search.value).slice(0, most)) {
      const its = new Date(visit.at).toLocaleDateString(language, { month: 'long', day: 'numeric', weekday: 'long' })
      if (its !== day) rows.push(make('h2', (day = its)))
      rows.push(row(visit, visit))
    }
  }
  const { scrollTop } = list
  list.replaceChildren(...(rows.length ? rows : [make('p', say(search.value.trim() ? 'nothingFound' : shelf === 'visits' ? 'noHistoryYet' : 'noBookmarks'), 'empty')]))
  list.scrollTop = scrollTop
}

for (const id of shelves) find(id).addEventListener('click', () => { shelf = id; list.scrollTop = 0; render() })
for (const span of spans) find(span).addEventListener('click', () => bridge.act({ do: 'clear', span }))
search.addEventListener('input', render)
bridge.onState(next => { state = next; render() })
render()
