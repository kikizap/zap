import curious from '../../../design/setup/poses/curious.svg?raw'
import pointer from '../../../design/setup/poses/pointer.svg?raw'
import { countdown, telling, wentWrong, weeksOf, type AccountView, type BoardApp, type BoardBridge, type BoardRow, type BoardState, type BoardStep, type WeekItem, type Weeks } from '../core/board'
import { languages, text, type TextKey } from '../core/catalog'
import { format } from '../core/format'
import { describeRetry, type Retry } from '../core/flow'
import { describeWhen, type When } from '../core/schedule'
import { swiper } from '../core/swipe'
import { art, icon, type IconName } from './boardArt'
import { mountTalk } from './talk'

declare global { interface Window { zapBoard: BoardBridge } }

interface DraftStep { app: string; inputs: Record<string, string | number>; on: 'done' | 'failed' | 'always'; retry?: Retry }
interface Draft { name: string; when: When; late: 'run' | 'skip'; onlyChanges: boolean; trusted: boolean; steps: DraftStep[] }

const bridge = window.zapBoard
const $ = <T extends HTMLElement = HTMLElement>(name: string) => document.querySelector<T>(name)
const workspace = $('#workspace')!, menu = document.createElement('nav'), page = document.createElement('div'), dialog = $<HTMLDialogElement>('#dialog')!
// These stay, so that the talk between them does too.
menu.className = 'side'
page.className = 'page'
workspace.append(menu, page)
let state: BoardState = await bridge.state()
const say = (key: TextKey) => text(key, state.language)
/** Names and results come from mini-apps and websites, so nothing goes into the page without this. */
const html = (words: unknown) => String(words ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const pose = (svg: string) => `<span class="zap" aria-hidden="true">${svg}</span>`

type Page = 'home' | 'list' | 'apps' | 'links' | 'settings'
let view: Page | 'edit' | 'runs' = 'home'
let kind: 'all' | 'refused' | 'saved' | 'hand' = 'all', picked = '', editing = false
let adding: { service: string } | undefined
let sort: 'name' | 'when' | 'next' | 'last' = 'next', rising = true
let filter = 'all', search = '', open = '', chosen = '', at = 0, insert: number | undefined, run = 0
let draft: Draft | undefined, clean = ''
let agreed: (() => void) | undefined, toast: ReturnType<typeof setTimeout> | undefined

const appOf = (id: string) => state.apps.find(app => app.id === id)
const row = () => state.rows.find(row => row.id === open)
const dirty = () => !!draft && JSON.stringify(draft) !== clean
const labels = { waiting: 'boardWaiting', running: 'boardRunning', retrying: 'flowRetrying', off: 'boardOff' } as const
const looks: Record<BoardRow['state'], [string, IconName]> = { waiting: ['idle', 'clock'], running: ['running', 'spin'], retrying: ['retry', 'retry'], off: ['off', 'pause'] }
/** The same little Markdown as in the speech bubble. */
const rich = (words: string) => format(words).map(({ kind, mark, inner, gap, spans }) => `<p class="${kind}${inner ? ' inner' : ''}${gap ? ' gap' : ''}"${mark ? ` data-mark="${html(mark)}"` : ''}>${spans.map(({ text, bold, code }) => code ? `<code>${html(text)}</code>` : bold ? `<b>${html(text)}</b>` : html(text)).join('')}</p>`).join('')
const badge = (look: string, name: IconName, words: string) => `<span class="pill ${look}">${icon(name, 14)}${html(words)}</span>`
const statusBadge = (status: BoardRow['state']) => badge(...looks[status], say(labels[status]))
const button = (act: string, name: IconName, words: string, extra = '', look = 'square', size = 18) => `<button type="button" class="${look}" data-act="${act}" aria-label="${html(words)}" title="${html(words)}" ${extra}>${icon(name, size)}</button>`
const toggle = (act: string, on: boolean, words: string, extra = '') => `<button type="button" role="switch" class="toggle" data-act="${act}" aria-checked="${on}" aria-label="${html(words)}" title="${html(words)}" ${extra}><span></span></button>`
const when = (date: string) => describeWhen({ type: 'once', at: date }, state.language)
const short = (date: string) => new Date(date).toLocaleString(state.language, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function notify(words: string) {
  clearTimeout(toast)
  $('#feedback')!.textContent = words
  toast = setTimeout(() => { $('#feedback')!.textContent = '' }, 5000)
}

function ask(title: string, yes: string, act: () => void) {
  agreed = act
  dialog.innerHTML = `<form method="dialog"><div class="dialog-head"><h2>${html(title)}</h2></div><div class="dialog-buttons">
    <button class="btn" value="no">${html(say('flowCancel'))}</button><button class="btn destructive" value="yes">${html(yes)}</button></div></form>`
  dialog.showModal()
}
dialog.addEventListener('close', () => { if (dialog.returnValue === 'yes') agreed?.(); dialog.returnValue = ''; agreed = undefined })
const leave = (act: () => void) => (dirty() ? ask(say('flowDiscardAsk'), say('flowDiscard'), act) : act())

const pages = [['home', 'navHome', 'bolt'], ['list', 'navFlows', 'flow'], ['apps', 'navApps', 'grid'], ['links', 'navLinks', 'user'], ['settings', 'navSettings', 'tune']] as const
function side() {
  const here = view === 'edit' || view === 'runs' ? 'list' : view, waiting = todos().length
  return pages.map(([key, name, look]) => `<button data-act="screen" data-key="${key}" aria-current="${here === key ? 'page' : 'false'}" title="${html(say(name))}">${icon(look, 19)}<span>${html(say(name))}</span>${key === 'home' && waiting ? `<i>${waiting}</i>` : ''}</button>`).join('')
}
const top = (name: TextKey, actions = '') => `<header class="bar list-bar"><h1 tabindex="-1">${html(say(name))}</h1><div class="actions">${actions}</div></header>`
const newFlow = () => `<button class="btn primary" data-act="new">${icon('plus', 19)}${html(say('flowNew'))}</button>`

/** What Zap cannot solve without the user. */
function todos(): { words: string; act: string; id: string }[] {
  return [
    ...state.settings.update ? [{ words: say('updateThere').replace('{version}', state.settings.update), act: 'update', id: '' }] : [],
    ...state.accounts.filter(account => account.refused).map(account => ({ words: `${named(account)}: ${say('linkRefused')}`, act: 'links', id: account.id })),
    ...state.rows.filter(row => row.state !== 'off' && wentWrong(row)).map(row => ({ words: say('homeFailed').replace('{name}', row.title), act: 'history', id: row.id })),
  ]
}

const clockTime = (date: string | Date) => new Date(date).toLocaleTimeString(state.language, { hour: 'numeric', minute: '2-digit' })
const dayTitle = (date: Date) => date.toLocaleDateString(state.language, { month: 'long', day: 'numeric', weekday: 'long' })
const plainly = (words: string) => format(words).map(({ spans }) => spans.map(({ text }) => text).join('')).join(' ')
/** The numbers of a lottery game, as the balls that people know. */
const balls = (words: string) => words.replace(/(?:\b\d{1,2}, ){5}\d{1,2}\b/g, game => `<span class="balls">${game.split(', ').map(n => `<i>${n}</i>`).join('')}</span>`)

/** Which week is the big one, counted from this one, and what the drawer shows. A day is counted from the Sunday of this week. */
let week = 0, drawer: { day: number; item?: string; from?: boolean; still?: boolean } | undefined
/** Workflows that were just made shine for a moment. */
let fresh: { ids: string[]; at: number } | undefined
let weeks: Weeks, back = 1
const ahead = 8, shineFor = 3400, lowHeight = 105, dayAt = (day: number) => weeks.days[back * 7 + day]!
const signs = { done: ['yes', 'check', 'dayDone'], failed: ['no', 'close', 'dayFailed'], running: ['busy', 'spin', 'dayRunning'], retrying: ['again', 'retry', 'flowRetrying'] } as const
const otherEnds: Record<string, TextKey> = { '◐': 'dayPartial', '■': 'dayStopped', '–': 'daySkipped' }
const sign = (kind: WeekItem['state']) => kind === 'soon' ? '' : `<i class="sign ${signs[kind][0]}" role="img" aria-label="${html(say(signs[kind][2]))}">${icon(signs[kind][1], 12)}</i>`
const signOf = (kind: WeekItem['state']) => kind === 'soon' ? '' : signs[kind][0]
const keyOf = (item: WeekItem) => `${item.id ?? 'hand'} ${item.state === 'running' ? 'now' : item.at ?? ''}`
/** A name, a picture and a time for something on a day. */
function face(item: WeekItem) {
  const row = state.rows.find(({ id }) => id === item.id), main = telling(item), first = row?.steps[0]
  return { row, main, name: row?.title ?? main?.title ?? '', pic: art(first?.app ?? main?.app ?? '', first?.kind ?? main?.kind ?? 'web'), time: item.state === 'running' ? say('boardRunning') : item.at ? clockTime(item.at) : row?.when ?? '' }
}
const isStar = (item: WeekItem) => item.state !== 'done' && item.state !== 'failed' && !!weeks.star && item.id === weeks.star.id && item.at === weeks.star.at
// When there is no room for all, what is running, wrong or next stays.
const weight = (item: WeekItem) => isStar(item) || item.state === 'running' ? 3 : item.state === 'failed' || item.state === 'retrying' ? 2 : item.state === 'soon' ? 1 : 0
const shine = (item: WeekItem) => { const since = fresh?.ids.includes(item.id ?? '') && item.state === 'soon' ? Date.now() - fresh.at : shineFor; return since < shineFor ? `style="animation-delay:-${since}ms"` : '' }

/** The name of the week on screen, for the talk about it. */
function weekName() {
  if (week === 0) return say('homeThisWeek')
  if (week === 1) return say('homeNextWeek')
  if (week === -1) return say('homeLastWeek')
  return new Intl.DateTimeFormat(state.language, { month: 'long', day: 'numeric' }).formatRange(dayAt(week * 7).date, dayAt(week * 7 + 6).date)
}

function ticket(item: WeekItem, day: number) {
  const { row, main, name, pic, time } = face(item), star = isStar(item), glow = shine(item)
  return `<button class="ticket ${signOf(item.state)} ${star ? 'main' : ''} ${glow ? 'fresh' : ''}" ${glow} data-act="one" data-key="${day}" data-id="${html(keyOf(item))}" data-weight="${weight(item)}" title="${html(`${name} · ${time}`)}"><span class="ticket-top">${pic}<small>${html(time)}</small></span>${sign(item.state)}<b>${html(name)}</b>${main ? `<small class="how">${html(plainly(main.text))}</small>` : star && row?.name ? `<small class="then">${html(row.steps.map(step => step.title).join(' → '))}</small>` : ''}</button>`
}
function chip(item: WeekItem, day: number) {
  const { name, pic, time } = face(item), star = isStar(item), glow = shine(item), words = html(`${name} · ${time}`)
  return `<button class="chip ${signOf(item.state)} ${star ? 'main' : ''} ${glow ? 'fresh' : ''}" ${glow} data-act="one" data-key="${day}" data-id="${html(keyOf(item))}" title="${words}" aria-label="${words}">${pic}<span>${star ? `<b>${html(name)}</b>` : ''}<small>${html(time)}</small></span>${sign(item.state)}</button>`
}
const more = (n: number) => html(say('homeMore').replace('{n}', String(n)))
/** Each week is there twice, big and low, and turns from one into the other when the calendar moves. */
function weekHtml(n: number) {
  const days = Array.from({ length: 7 }, (_, at) => ({ at: n * 7 + at, ...dayAt(n * 7 + at) })), today = weeks.today - back * 7
  const look = (at: number) => at === today ? 'today' : at < today ? 'gone' : ''
  const big = days.map(({ at, date, items }) => {
    // The first of a month says which month it is, and the first of January the year too.
    const newYear = !date.getMonth(), turn = date.getDate() === 1 ? `<i class="turn ${newYear ? 'year' : ''}">${html(date.toLocaleDateString(state.language, { month: 'short', ...(newYear && { year: 'numeric' }) }))}</i>` : ''
    return `<section class="day ${look(at)}">${turn}<header><span>${html(date.toLocaleDateString(state.language, { weekday: 'short' }))}</span><b${at === today ? ' aria-current="date"' : ''}>${date.getDate()}</b></header>${items.map(item => ticket(item, at)).join('')}<button class="more" data-act="day-all" data-key="${at}" hidden></button></section>`
  })
  // The columns above say which weekday it is.
  const low = days.map(({ at, date, items }) => {
    const kept = new Set([...items].sort((a, b) => weight(b) - weight(a)).slice(0, 2)), rest = items.length - kept.size, first = date.getDate() === 1
    const name = first ? date.toLocaleDateString(state.language, { month: 'short', day: 'numeric' }) : String(date.getDate())
    return `<section class="${look(at)}" data-week="${n}" aria-label="${html(dayTitle(date))}"><header><b class="${first ? 'first' : ''}">${html(name)}</b>${rest ? `<button data-act="day-all" data-key="${at}" aria-label="${more(rest)}">+${rest}</button>` : ''}</header>${items.filter(item => kept.has(item)).map(item => chip(item, at)).join('')}</section>`
  })
  return `<div class="wk" data-week="${n}"><div class="week">${big.join('')}</div><div class="ahead">${low.join('')}</div></div>`
}

/** The weeks to scroll through, from Sunday to Saturday. This one is there first, with the next one below it. */
function homeScreen() {
  const now = new Date(), oldest = state.runs.at(-1), todo = todos()
  back = Math.min(26, Math.max(1, oldest ? Math.ceil((now.getTime() - new Date(oldest.started).getTime()) / 604_800_000) : 1))
  weeks = weeksOf(state.rows, state.runs, now, back, ahead)
  week = Math.max(-back, Math.min(ahead - 1, week))
  const running = state.rows.find(row => row.state === 'running'), next = state.rows.find(row => row.id === weeks.star?.id)
  const about = running ? html(say('homeDoing').replace('{name}', running.steps.find(step => step.state === 'running')?.title ?? running.title))
    : next ? html(say('homeStarts')).replace('{name}', () => html(next.title)).replace('{time}', `<strong>${html(countdown(new Date(weeks.star!.at).getTime() - now.getTime(), state.language))}</strong>`) : html(say('homeNone'))
  // One that is red on this week already need not be said again.
  const plain = new Set(weeks.days.slice(back * 7, weeks.today + 1).flatMap(({ items }) => items.filter(({ state }) => state === 'failed' || state === 'retrying').map(({ id }) => id)))
  const wrong = todo.filter(({ act, id }) => act !== 'history' || !plain.has(id)).slice(0, 2).map(({ words, act, id }) => `<button class="alarm" data-act="${act}" data-id="${html(id)}">${icon('warning', 15)}<span>${html(words)}</span></button>`).join('')
  return `<div class="scroll home"><header class="week-head"><div><h1 tabindex="-1"></h1><p>${about}</p></div><div class="week-do"><button class="btn to-now" data-act="to-now">${html(say('homeBack'))}</button>${newFlow()}</div>${wrong ? `<div class="alarms">${wrong}</div>` : ''}</header>
    <div id="weeks" tabindex="0" role="group" aria-label="${html(say('homeWeeks'))}"><div class="view"><div class="track still">${Array.from({ length: back + 1 + ahead }, (_, n) => weekHtml(n - back)).join('')}</div></div></div></div>${drawerHtml()}`
}

/** One thing on a day, or everything on it. */
function drawerHtml() {
  if (!drawer) return ''
  const { date, items } = dayAt(drawer.day), wanted = drawer.item
  // It may have started or ended meanwhile. Then it is still the same workflow that is looked at.
  const item = wanted === undefined ? undefined : items.find(item => keyOf(item) === wanted) ?? items.find(({ id }) => id && wanted.startsWith(`${id} `))
  if (wanted !== undefined && !item) { drawer = undefined; return '' }
  if (item) drawer.item = keyOf(item)
  const cell = (item: WeekItem) => { const { main, name, pic, time } = face(item); return `<button class="thing ${signOf(item.state)}" data-act="one-of" data-key="${drawer!.day}" data-id="${html(keyOf(item))}">${pic}<span class="row-copy"><b>${html(name)}</b><small>${html(time)}${item.id ? '' : ` · ${html(say('dayByHand'))}`}</small><small class="how">${html(main ? plainly(main.text) : say(item.state === 'running' ? 'dayRunning' : 'daySoon'))}</small></span>${sign(item.state)}</button>` }
  const head = !item ? `<h2>${html(dayTitle(date))}</h2>` : drawer.from ? `<button class="btn" data-act="day-all" data-key="${drawer.day}">${icon('back', 16)}${html(date.toLocaleDateString(state.language, { month: 'long', day: 'numeric' }))}</button>` : '<span></span>'
  const title = item ? face(item).name : dayTitle(date), still = drawer.still
  drawer.still = true
  return `<div class="drawer ${still ? 'still' : ''}"><section role="dialog" aria-label="${html(title)}"><header>${head}<button class="btn" data-act="shut">${html(say('homeClose'))}</button></header>${item ? oneHtml(item, date) : items.map(cell).join('')}</section></div>`
}
function oneHtml(item: WeekItem, date: Date) {
  const { row, main, name, pic, time } = face(item), kind = item.state, at = kind === 'running' || !item.at ? time : clockTime(item.at)
  const ended = kind === 'soon' ? say('daySoon') : kind === 'retrying' ? say('dayRetry').replace('{time}', short(item.at!)) : kind === 'failed' ? say(otherEnds[main?.mark ?? ''] ?? 'dayFailed') : say(signs[kind][2])
  // While it runs the workflow knows how far it is. Of a day that is over only the runs are left.
  const steps = row && row.steps.length > 1 ? row.steps.map(step => { const run = item.runs.find(run => run.app === step.app), now = kind === 'running' ? step.state : undefined; return `<li>${art(step.app, step.kind)}<span>${html(step.title)}</span>${now === 'running' || now === 'done' || now === 'failed' ? sign(now) : kind !== 'running' && run ? sign(run.ok ? 'done' : 'failed') : ''}</li>` }).join('') : ''
  const act = (name: string, id: string, words: TextKey) => `<button class="btn" data-act="${name}" data-id="${html(id)}">${html(say(words))}</button>`
  const deeds = row ? `${act('edit', row.id, 'dayOpenFlow')}${row.state === 'running' ? act('stop', row.id, 'stop') : act('again', row.id, kind === 'soon' ? 'flowRun' : 'dayAgain')}` : main && appOf(main.app) ? act('to-app', main.app, 'dayOpenApp') : ''
  return `<div class="what">${pic}<div><h2>${html(name)}</h2><small>${html(`${dayTitle(date)} · ${at}`)}${item.id ? '' : ` · ${html(say('dayByHand'))}`}</small></div></div>
    <div class="ended ${signOf(kind)}">${sign(kind)}<b>${html(ended)}</b></div>${main ? `<div class="told">${main.app === 'lotto-buy' ? balls(rich(main.text)) : rich(main.text)}</div>` : ''}${steps ? `<h3>${html(say('daySteps'))}</h3><ol class="stages">${steps}</ol>` : ''}<div class="deeds">${deeds}</div>`
}

/** Sizes the weeks once they are on the page: how high the big one is, and how much fits on a day. */
function settle() {
  const box = $('#weeks')
  if (!box) return
  const big = box.clientHeight - 14 - lowHeight - 8 - 26
  box.style.setProperty('--big', `${big}px`)
  const days = [...box.querySelectorAll<HTMLElement>('.day')].map(day => ({ day, tickets: [...day.querySelectorAll<HTMLElement>('.ticket')], more: day.querySelector<HTMLElement>('.more')! })).filter(({ tickets }) => tickets.length)
  for (const { tickets, more } of days) { more.hidden = true; for (const ticket of tickets) ticket.hidden = false }
  // All sizes are read before anything is hidden, or the page would be laid out again for each day.
  const sizes = days.map(({ tickets }) => ({ room: big - tickets[0]!.offsetTop - 9, heights: tickets.map(ticket => ticket.offsetHeight + 7) }))
  for (const [n, { tickets, more: rest }] of days.entries()) {
    const { room, heights } = sizes[n]!, all = heights.reduce((sum, height) => sum + height, -7)
    if (all <= room) continue
    let left = room - 37
    const kept = new Set<HTMLElement>()
    for (const ticket of [...tickets].sort((a, b) => Number(b.dataset.weight) - Number(a.dataset.weight))) {
      const height = heights[tickets.indexOf(ticket)]!
      if (kept.size && height > left) break
      kept.add(ticket)
      left -= height
    }
    for (const ticket of tickets) ticket.hidden = !kept.has(ticket)
    rest.hidden = kept.size === tickets.length
    rest.innerHTML = more(tickets.length - kept.size)
  }
  place()
  void box.offsetHeight
  box.querySelector('.track')!.classList.remove('still')
}
/** Puts the week that is looked at on top. */
function place() {
  const track = $('#weeks .track')
  if (!track) return
  for (const each of track.children as HTMLCollectionOf<HTMLElement>) {
    const n = Number(each.dataset.week)
    each.classList.toggle('top', n === week)
    // Only the two weeks on screen can be reached with the keyboard.
    each.toggleAttribute('inert', n < week || n > week + 1)
  }
  track.style.transform = `translateY(${14 - (week + back) * (lowHeight + 8)}px)`
  const title = $('.week-head h1')!
  title.textContent = week ? weekName() : say('homeWeek')
  title.classList.toggle('long', Math.abs(week) > 1)
  $('.to-now')!.hidden = week === 0
}
function toWeek(next: number) {
  const now = Math.max(-back, Math.min(ahead - 1, next))
  if (now === week) return
  week = now
  place()
  document.dispatchEvent(new Event('week'))
}
/** Closes the drawer and goes back to the card that opened it. */
function shut() {
  const { day, item } = drawer!
  drawer = undefined
  render(item === undefined ? `.wk.top [data-act="day-all"][data-key="${day}"]:not([hidden])` : `.wk.top [data-act="one"][data-key="${day}"][data-id="${CSS.escape(item)}"]:not([hidden])`)
  // On a small window the card may have had no room.
  if (document.activeElement === document.body) $('#weeks')?.focus()
}

/** Services people know by another name than their address. */
const services: Record<string, { en: string; ko: string; color: string }> = {
  'dhlottery.co.kr': { en: 'Donghaeng Lottery', ko: '동행복권', color: '#ffb2c8' }, 'com.kakao.KakaoTalkMac': { en: 'KakaoTalk', ko: '카카오톡', color: '#ffe338' },
  'naver.com': { en: 'Naver', ko: '네이버', color: '#9deab8' }, 'google.com': { en: 'Google', ko: '구글', color: '#cfe0ff' }, 'gmarket.co.kr': { en: 'Gmarket', ko: 'G마켓', color: '#a6c6ff' },
}
const serviceName = (service: string) => (Object.hasOwn(services, service) ? services[service]![state.language] : service)
const named = ({ service, tag }: { service: string; tag: string }) => [serviceName(service), tag].filter(Boolean).join(' · ')
const tile = (service: string) => `<span class="tile" style="background:${services[service]?.color ?? '#e6e7ec'}" aria-hidden="true">${html([...serviceName(service)][0]?.toUpperCase())}</span>`
const accountBadge = (account: AccountView) => account.refused ? badge('error', 'warning', say('linkRefused')) : account.saved ? badge('ok', 'ok', say('accountAuto')) : badge('off', 'pause', say('accountByHand'))

function linksScreen() {
  const words = search.trim().toLowerCase()
  const kinds = { all: () => true, refused: (a: AccountView) => a.refused, saved: (a: AccountView) => a.saved && !a.refused, hand: (a: AccountView) => !a.saved }
  const has = (account: AccountView) => `${named(account)} ${account.service} ${account.user} ${account.apps.filter(app => app.on).map(app => app.title).join(' ')}`.toLowerCase().includes(words)
  const shown = state.accounts.filter(account => kinds[kind](account) && has(account)).sort((a, b) => Number(b.refused) - Number(a.refused) || named(a).localeCompare(named(b)))
  const filters = (['all', 'refused', 'saved', 'hand'] as const).map(key => `<button data-act="kind" data-key="${key}" aria-pressed="${kind === key}">${html(say(({ all: 'flowAll', refused: 'accountCheckMe', saved: 'accountAuto', hand: 'accountByHand' } as const)[key]))}<span>${state.accounts.filter(kinds[key]).length}</span></button>`).join('')
  // Services that a mini-app could sign in to, but has no account for.
  const missing = [...new Set(state.apps.filter(app => app.account?.state === 'none' && !state.accounts.some(a => a.apps.some(({ app: id }) => id === app.id))).map(app => app.account!.service))]
  const rows = shown.map(account => `<button class="account-row" data-act="account" data-id="${html(account.id)}" aria-pressed="${current()?.id === account.id && !adding}">${tile(account.service)}<span class="row-copy"><b>${html(serviceName(account.service))}${account.tag ? ` <span class="gate">${html(account.tag)}</span>` : ''}</b><small>${html([account.user, ...account.apps.filter(app => app.on).map(app => app.title)].join(' · '))}</small></span>${accountBadge(account)}</button>`).join('')
  const wanted = missing.map(service => `<button class="account-row" data-act="addAccount" data-id="${html(service)}">${tile(service)}<span class="row-copy"><b>${html(serviceName(service))}</b><small>${html(say('linkFor').replace('{name}', state.apps.filter(app => app.account?.service === service).map(app => app.title).join(', ')))}</small></span>${icon('plus', 18)}</button>`).join('')
  const add = `<label class="search"><span hidden>${html(say('accountFind'))}</span>${icon('search', 18)}<input type="search" id="search" value="${html(search)}" placeholder="${html(say('accountFind'))}"></label><button class="btn primary" data-act="addAccount">${icon('plus', 19)}${html(say('accountAdd'))}</button>`
  return `${top('navLinks', add)}<div class="account-tools"><nav class="filters small">${filters}</nav></div>
    <div class="workarea"><section class="canvas accounts">${rows || `<p class="hint">${html(say(state.accounts.length ? 'accountNone' : 'linksAbout'))}</p>`}${wanted ? `<h2>${html(say('accountWanted'))}</h2>${wanted}` : ''}</section>
    <aside class="inspector">${adding ? accountForm(undefined, adding.service) : current() ? accountPanel(current()!) : `<p class="hint">${html(say('linksAbout'))}</p>`}</aside></div>`
}

const current = () => state.accounts.find(account => account.id === picked) ?? state.accounts[0]
function accountPanel(account: AccountView) {
  if (editing) return accountForm(account, account.service)
  const id = `data-id="${html(account.id)}"`, isSite = account.direct !== undefined
  const uses = account.apps.map(({ app, title, on }) => `<div class="group-line"><span>${html(title)}</span>${toggle('allow', on, title, `${id} data-key="${html(app)}"`)}</div>`).join('')
  const log = account.log.map(({ what, ok, at }) => `<li><b class="${ok ? 'ok' : 'error'}">${ok ? '✓' : '✕'}</b><span>${html(what)}</span><time>${html(short(at))}</time></li>`).join('')
  return `<div class="app-head">${tile(account.service)}<div><h2>${html(named(account))}</h2><small>${html([isSite ? account.service : say('kindApp'), account.user].join(' · '))}</small></div></div><div class="form">
    ${account.refused ? `<p class="note bad">${icon('warning')}${html(say('accountRefused'))}</p>` : ''}<p class="hint">${html(say(account.saved ? 'accountAutoAbout' : 'accountByHandAbout'))}</p>
    <div class="actions"><button class="btn" data-act="editAccount">${html(say(account.saved ? 'accountChange' : 'accountAddPassword'))}</button>${isSite ? `<button class="btn" data-act="openAccount" ${id}>${html(say('accountOpen'))}</button>` : ''}${button('removeAccount', 'trash', say('accountForget'), id, 'square subtle danger')}</div>
    ${account.saved ? `<section class="retry-group"><h3>${html(say('accountApps'))}</h3>${uses || `<p class="hint">${html(say('accountNoApps'))}</p>`}</section>
    ${isSite ? `<section class="retry-group"><div class="group-line"><strong>${html(say('accountDirect'))}</strong>${toggle('direct', !!account.direct, say('accountDirect'), id)}</div><p class="hint">${html(say('accountDirectAbout'))}</p></section>` : ''}` : ''}
    <section class="retry-group"><h3>${html(say('accountLog'))}</h3>${log ? `<ol class="uses">${log}</ol>` : `<p class="hint">${html(say('accountUnused'))}</p>`}</section></div>`
}

function accountForm(account: AccountView | undefined, service: string) {
  // Only a site the user is still typing needs a box of its own.
  const known = !!service
  // The Mac app is signed in to one account at a time, so there is nothing to tell apart.
  const isTalk = service === 'com.kakao.KakaoTalkMac'
  const field = (name: string, label: TextKey, value = '', type = 'text', hint = '') => `<label class="group"><span>${html(say(label))}</span><input class="field" name="${name}" type="${type}" value="${html(value)}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${html(hint)}"></label>`
  return `<div class="panel-head"><h2>${html(say(account ? 'accountChange' : 'accountAdd'))}</h2>${button('closeAccount', 'close', say('flowCancel'), '', 'square subtle')}</div>
    <form class="form connect" id="account" data-id="${html(account?.id ?? '')}">${known ? `<div class="app-head">${tile(service)}<div><b>${html(serviceName(service))}</b></div></div><input type="hidden" name="service" value="${html(service)}">` : field('service', 'accountService', service, 'text', 'naver.com')}
    ${field('user', isTalk ? 'talkUser' : 'accountUser', account?.user)}${field('password', 'accountPassword', '', 'password')}${isTalk ? '<input type="hidden" name="tag" value="">' : field('tag', 'accountTag', account?.tag ?? '', 'text', say('accountTagHint'))}
    <p class="hint">${html(say('accountEmptyPassword'))}</p><p class="note">${icon('ok')}${html(say('kakaoKept'))}</p><button class="btn primary">${html(say('flowSave'))}</button></form>`
}

function settingsScreen() {
  const { settings } = state
  const line = (name: TextKey, about: TextKey | undefined, control: string) => `<div class="setting"><div><b>${html(say(name))}</b>${about ? `<small>${html(say(about))}</small>` : ''}</div>${control}</div>`
  const choose = (name: string, options: [string, string][], value = '') => `<div class="segments" role="group">${options.map(([key, words]) => `<button data-act="set" data-id="${name}" data-key="${key}" aria-pressed="${key === value}">${html(words)}</button>`).join('')}</div>`
  const brains = settings.brains.map((name): [string, string] => [name, name === 'codex' ? 'Codex' : 'Claude Code'])
  return `${top('navSettings')}<div class="scroll settings"><section class="card">
    ${line('setBrain', 'setBrainAbout', brains.length ? choose('brain', brains, settings.brain) : `<small>${html(say('setNoBrain'))}</small>`)}
    ${line('setLanguage', undefined, choose('language', languages.map(language => [language, text('languageName', language)]), settings.language))}
    ${settings.computer ? line('setComputer', 'setComputerAbout', choose('computer', [['auto', say('computerAuto')], ['ask', say('computerAsk')], ['off', say('computerOff')]], settings.computer)) : ''}</section>
    <section class="card">${line('setAsking', 'setAskingAbout', choose('asking', [['needed', say('askingNeeded')], ['always', say('askingAlways')]], settings.asking))}</section>
    <section class="card">${line('setAwake', undefined, toggle('switch', settings.stayAwake, say('setAwake'), 'data-id="stayAwake"'))}${settings.openAtLogin === undefined ? '' : line('setLogin', undefined, toggle('switch', settings.openAtLogin, say('setLogin'), 'data-id="openAtLogin"'))}</section>
    <section class="card">${line('setBrowser', 'setBrowserAbout', `<div class="actions"><button class="btn" data-act="browserMenu">${html(say('setBrowserMore'))}</button><button class="btn" data-act="browser">${html(say('setBrowserOpen'))}</button></div>`)}
    ${line('setForget', 'setForgetAbout', `<button class="btn" data-act="distrust" ${settings.trusts ? '' : 'disabled'}>${html(say('setForgetDo'))}</button>`)}</section>
    <section class="card">${line('setVersion', undefined, settings.update ? `<button class="btn primary" data-act="update">${html(say('updateGet').replace('{version}', settings.update))}</button>` : `<small>Zap ${html(settings.version)}</small>`)}</section></div>`
}

function listScreen() {
  if (!state.rows.length) return `${top('navFlows', newFlow())}<section class="blank dotted"><div class="empty-art">${pose(pointer)}</div><h2>${html(say('flowEmpty'))}</h2><p>${html(say('flowEmptyAbout'))}</p></section>`
  const kinds = ['all', 'waiting', 'running', 'retrying', 'off'] as const
  const filters = kinds.map(key => {
    const count = key === 'all' ? state.rows.length : state.rows.filter(row => row.state === key).length
    return `<button data-act="filter" data-key="${key}" aria-pressed="${filter === key}">${html(say(key === 'all' ? 'flowAll' : labels[key]))}<span>${count}</span></button>`
  }).join('')
  const by: Record<typeof sort, (row: BoardRow) => string> = {
    name: row => row.title, when: row => `${row.time.type}${row.when}`, last: row => row.runs[0]?.started ?? '',
    // Running ones come first, and the ones that are off last.
    next: row => (row.state === 'running' ? '0' : row.state === 'off' ? '9' : row.next ?? row.due ?? '8'),
  }
  const rows = state.rows.filter(row => filter === 'all' || row.state === filter).sort((a, b) => (rising ? 1 : -1) * by[sort](a).localeCompare(by[sort](b), state.language))
  const head = (key: typeof sort, name: TextKey, look = '') => `<button data-act="sort" data-key="${key}" class="${look}" ${sort === key ? `aria-sort="${rising ? 'ascending' : 'descending'}"` : ''}>${html(say(name))}${icon('down', 13)}</button>`
  return `${top('navFlows', newFlow())}<div class="flows-bar"><nav class="filters small">${filters}</nav></div>
    <div class="flows"><div class="cols head">${head('name', 'flowTabList')}${head('when', 'flowTrigger')}${head('next', 'flowNextRun')}${head('last', 'flowLast', 'extra')}<span></span></div>
    <ul>${rows.map(line).join('')}</ul></div><footer class="summary">${icon('clock', 15)}${html(say('boardNote'))}</footer>`
}

/** `full` is for what may be cut off. */
const twoLines = (first: string, second: string, look = '', full = '') => `<span class="two ${look}"><b${full ? ` title="${full}"` : ''}>${first}</b><small title="${second}">${second}</small></span>`
const dots = { waiting: 'wait', running: 'run', retrying: 'retry', off: '' } as const

/** Two lines in every column, so that they line up from row to row. */
function line(row: BoardRow) {
  const next = row.next ?? row.due, last = row.runs[0], id = `data-id="${html(row.id)}"`, first = row.steps[0]!
  const extras = [first.retry && describeRetry(first.retry, state.language), row.onlyChanges && say('flowOnlyNew')].filter(Boolean).join(' · ') || say(row.time.type === 'once' ? 'flowOnce' : 'flowRepeats')
  const soon = next ? say('boardIn').replace('{time}', countdown(new Date(next).getTime() - Date.now(), state.language)) : ''
  const status = row.state === 'waiting' ? [soon, next ? short(next) : ''] : row.state === 'retrying' ? [say(labels.retrying), soon] : [say(labels[row.state]), row.state === 'running' ? row.steps.find(step => step.state === 'running')?.title ?? '' : '']
  const [how, since] = last ? [`<span class="${last.ok ? 'ok' : 'error'}">${html(last.mark)} ${html(say(last.ok ? 'flowDone' : 'flowFailed'))}</span>`, html(short(last.started))] : ['—', html(say('boardNever'))]
  return `<li class="cols flow ${row.state === 'off' ? 'resting' : ''}" data-act="edit" ${id}>
    <button class="cell" data-act="edit" ${id}>${art(first.app, first.kind)}${twoLines(html(row.title), html(row.steps.map(step => step.title).join(' → ')), 'name', html(row.title))}</button>
    <span class="cell"><i class="kind k-time" aria-hidden="true">${icon(row.time.type === 'once' ? 'calendar' : 'clock', 17)}</i>${twoLines(html(row.when), html(extras), '', html(row.when))}</span>
    <span class="cell plain">${twoLines(`<i class="dot ${dots[row.state]}"></i>${html(status[0])}`, html(status[1]))}</span>
    <button class="cell plain extra" data-act="history" ${id}>${twoLines(how!, since!)}</button>
    <span class="ends">${row.state === 'running' ? button('stop', 'stop', say('stop'), id) : button('run', 'play', `${say('runNow')}: ${row.title}`, id, 'square play', 16)}${toggle('power', row.state !== 'off', `${say('scheduleOn')}: ${row.title}`, id)}</span></li>`
}

const kinds = { web: 'kindWeb', app: 'kindApp', open: 'kindOpen', message: 'kindMessage' } as const
function appsScreen() {
  const words = search.trim().toLowerCase()
  const shown = state.apps.filter(app => `${app.title} ${app.summary} ${app.uses.join(' ')}`.toLowerCase().includes(words))
  const cards = shown.map(app => `<button class="app-card" data-act="app" data-id="${html(app.id)}" aria-pressed="${chosen === app.id}">${art(app.id, app.kind)}
    <span class="node-copy"><b>${html(app.title)}</b><small>${html(app.summary)}</small><span class="tags"><i>${html(say(kinds[app.kind]))}</i>${app.signedIn ? `<i>${html(say('usesSignIn'))}</i>` : ''}${app.changes ? `<i class="warn">${html(say('flowCan'))}</i>` : ''}</span></span></button>`).join('')
  const broken = state.problems.map(({ id, message }) => `<p class="note">${icon('warning')}${html(id)}: ${html(message)}</p>`).join('')
  return `${top('navApps')}<div class="workarea"><section class="canvas dotted"><div class="tools"><label class="search">${icon('search', 18)}<input type="search" id="search" value="${html(search)}" aria-label="${html(say('flowPick'))}" placeholder="${html(say('flowPick'))}"></label>
    <div class="actions"><button class="text-btn" data-act="folder">${html(say('miniAppFolder'))}</button>${button('reload', 'retry', say('miniAppReload'))}</div></div><div class="app-grid">${cards}</div>${broken}</section>
    <aside class="inspector">${appPanel(appOf(chosen) ?? shown[0])}</aside></div>`
}

function appPanel(app?: BoardApp) {
  if (!app) return ''
  const fact = (name: TextKey, words: string) => `<div class="group"><span>${html(say(name))}</span><p>${html(words)}</p></div>`
  return `<div class="app-head">${art(app.id, app.kind)}<div><h2>${html(app.title)}</h2><small>${html(say(app.builtIn ? 'flowBuiltIn' : 'flowMine'))} · ${html(app.version)}</small></div></div>
    <div class="form"><p>${html(app.summary)}</p>${app.uses.length ? fact('flowUses', app.uses.join(', ')) : ''}${app.practice ? '' : app.inputs.map(input => group(`${input.label}${input.required ? ' *' : ''}`, input.options ? `<select class="field" data-run="${html(input.name)}">${input.required ? '' : '<option value="">—</option>'}${input.options.map(option => `<option value="${html(option)}">${html(input.names?.[option] ?? option)}</option>`).join('')}</select>` : `<input class="field" data-run="${html(input.name)}" type="${input.type === 'number' ? 'number' : 'text'}">`)).join('')}
    ${app.changes || app.kind === 'web' ? `<p class="note">${icon(app.changes ? 'warning' : 'ok')}${html(app.changes ? [say('flowAsks'), app.limit].filter(Boolean).join(' ') : say('flowReads'))}</p>` : ''}
    ${app.account && app.account.state !== 'ready' ? `<div class="group-line"><span>${html(serviceName(app.account.service))}</span><button class="btn" data-act="addFor" data-id="${html(app.account.service)}">${html(say('homeFix'))}</button></div>` : ''}
    ${app.practice ? `<button class="btn" data-act="practise" data-id="${html(app.id)}">${icon('play', 15)}${html(say('practise'))}</button><p class="hint">${html(say('practiseAbout'))}</p>` : `<button class="btn" data-act="start" data-id="${html(app.id)}">${icon('play', 15)}${html(say('flowRun'))}</button>`}
    <button class="btn primary" data-act="make" data-id="${html(app.id)}">${icon('plus')}${html(say('flowMake'))}</button></div>`
}

function detailScreen() {
  const edit = view === 'edit', now = row()
  const name = edit ? `<label class="title-input"><input id="name" data-field="name" value="${html(draft!.name)}" maxlength="60" placeholder="${html(say('flowNew'))}" aria-label="${html(say('flowName'))}">${icon('edit', 17)}</label>` : `<h1 class="history-title">${html(now?.title)}</h1>`
  const runner = !now ? '' : now.state === 'running' ? `<button class="btn" data-act="stop" data-id="${html(open)}">${icon('stop', 15)}${html(say('stop'))}</button>` : `<button class="btn" id="run" data-act="run" data-id="${html(open)}" ${dirty() ? 'disabled' : ''}>${icon('play', 15)}${html(say('runNow'))}</button>`
  return `<header class="bar detail-bar">${button('back', 'back', say('flowBack'), '', 'square back', 21)}${name}<div class="actions">${runner}${edit ? `<button class="btn primary" id="save" data-act="save" ${dirty() ? '' : 'disabled'}>${icon('check', 17)}${html(say('flowSave'))}</button>` : ''}</div></header>
    <div class="sub-bar"><nav class="filters"><button data-act="tab-edit" aria-pressed="${edit}">${icon('flow', 17)}${html(say('flowEdit'))}</button>${now ? `<button data-act="tab-runs" aria-pressed="${!edit}">${icon('history', 17)}${html(say('flowRuns'))}</button>` : ''}</nav>
    <div class="side-actions">${now ? `${statusBadge(now.state)}${toggle('power', now.state !== 'off', say('scheduleOn'), `data-id="${html(open)}"`)}${button('delete', 'trash', say('flowDelete'), '', 'square subtle danger')}` : ''}</div></div>
    <div class="workarea"><section class="canvas dotted">${chain()}</section><aside class="inspector">${edit ? insert === undefined ? at ? stepPanel() : startPanel() : picker() : runsPanel()}</aside></div>`
}

/** What a step does, in one line. */
const does = (step: { app: string; inputs: Record<string, string | number> }) => Object.entries(step.inputs).filter(([, value]) => value !== '')
  .map(([name, value]) => appOf(step.app)?.inputs.find(input => input.name === name)?.names?.[value] ?? String(value).replaceAll('{result}', say('flowResult'))).join(', ') || appOf(step.app)?.summary || step.app

const stepLooks: Partial<Record<NonNullable<BoardStep['state']>, [string, IconName, TextKey]>> = {
  waiting: ['idle', 'clock', 'boardWaiting'], running: ['running', 'spin', 'boardRunning'], retrying: ['retry', 'retry', 'flowRetrying'], done: ['ok', 'ok', 'flowDone'], failed: ['error', 'warning', 'flowFailed'], skipped: ['skipped', 'skip', 'flowSkipped'],
}
function chain() {
  const edit = view === 'edit', now = row(), steps: (DraftStep | BoardStep)[] = edit ? draft!.steps : now?.steps ?? []
  const nodes = [undefined, ...steps].map((step, n) => {
    const app = step && appOf(step.app), on = insert === undefined && at === n && edit, live = !edit && step && 'state' in step ? step as BoardStep : undefined
    const name = step ? `${say('flowStep').replace('{n}', String(n))} · ${app?.title ?? step.app}` : say('flowStart')
    const head = step ? does(step) : edit ? describeWhen(draft!.when, state.language) : now?.when ?? ''
    const gate = step && n > 1 ? `<span class="gate">${html(say(step.on === 'done' ? 'onDone' : step.on === 'failed' ? 'onFailed' : 'flowAlways'))}</span>` : ''
    const again = live?.state === 'retrying' && now?.next ? `<small class="node-retry retry">${icon('clock', 14)}${html(when(now.next))}</small>` : step?.retry ? `<small class="node-retry">${icon('retry', 14)}${html(describeRetry(step.retry, state.language))}</small>` : ''
    const look = live?.state && stepLooks[live.state]
    const status = look ? badge(look[0], look[1], live!.tries && live!.tries > 1 ? `${say(look[2])} · ${say('flowTry').replace('{n}', String(live!.tries))}` : say(look[2])) : edit ? icon('chevron', 17) : ''
    const link = n ? `<div class="line">${edit ? button('insert', 'plus', say('flowAdd'), `data-at="${n - 1}"`, `insert ${insert === n - 1 ? 'selected' : ''}`, 16) : ''}</div>` : ''
    return `${link}<button class="node ${on ? 'selected' : ''}" data-act="node" data-at="${n}" aria-pressed="${on}" ${edit ? '' : 'disabled'}>${art(step?.app ?? 'start', app?.kind)}<span class="node-copy"><span class="overline">${html(name)}${gate}</span><b title="${html(head)}">${html(head)}</b>${again}</span>${status}</button>`
  })
  return `<div class="chain">${nodes.join('')}${edit && steps.length < 6 ? `<div class="line finish"></div><button class="add-last ${insert === steps.length ? 'selected' : ''}" data-act="insert" data-at="${steps.length}">${icon('plus', 16)}${html(say('flowAdd'))}</button>` : ''}</div>`
}

const group = (name: string, control: string) => `<label class="group"><span>${html(name)}</span>${control}</label>`
const pick = (field: string, options: [string | number, string][], value: string | number) => `<select class="field" data-field="${field}">${options.map(([key, name]) => `<option value="${html(key)}" ${key === value ? 'selected' : ''}>${html(name)}</option>`).join('')}</select>`
const box = (field: string, type: string, value: string | number, extra = '') => `<input class="field" data-field="${field}" type="${type}" value="${html(value)}" ${extra}>`
const segments = (act: string, options: [string, string][], value: string) => `<div class="segments" role="group">${options.map(([key, name]) => `<button type="button" data-act="${act}" data-key="${key}" aria-pressed="${key === value}">${html(name)}</button>`).join('')}</div>`

function startPanel() {
  const { when, late } = draft!
  // January 4, 2026 is a Sunday.
  const day = (n: number) => new Date(2026, 0, 4 + n).toLocaleDateString(state.language, { weekday: 'short' })
  const types: [string, string][] = [['once', say('flowOnce')], ['hours', say('flowHours')], ['daily', say('flowDaily')], ['weekly', say('flowWeekly')], ['monthly', say('flowMonthly')]]
  return `<div class="panel-head"><h2>${html(say('flowStart'))}</h2></div><div class="form">${group(say('flowRepeat'), pick('type', types, when.type))}
    ${when.type === 'weekly' ? `<div class="group"><span>${html(say('flowDays'))}</span><div class="segments days">${[0, 1, 2, 3, 4, 5, 6].map(n => `<button type="button" data-act="day" data-key="${n}" aria-pressed="${when.days.includes(n)}">${html(day(n))}</button>`).join('')}</div></div>` : ''}
    ${when.type === 'monthly' ? group(say('flowDay'), box('day', 'number', when.day, 'min="1" max="31"')) : ''}${when.type === 'hours' ? group(say('flowEvery'), box('every', 'number', when.every, 'min="1" max="24"')) : ''}
    ${when.type === 'once' ? group(say('flowDate'), box('at', 'datetime-local', when.at)) : ''}${'time' in when ? group(say('flowTime'), box('time', 'time', when.time)) : ''}
    <div class="group"><span>${html(say('flowLate'))}</span>${segments('late', [['run', say('flowLateRun')], ['skip', say('flowLateSkip')]], late)}</div>
    <div class="group-line"><span>${html(say('flowOnlyNew'))}</span>${toggle('onlyNew', draft!.onlyChanges, say('flowOnlyNew'))}</div></div>`
}

function stepPanel() {
  const step = draft!.steps[at - 1]!, app = appOf(step.app), { retry } = step
  const inputs = (app?.inputs ?? []).map(input => {
    const value = step.inputs[input.name] ?? '', field = `input:${input.name}`
    if (input.type === 'choice' && input.options!.length <= 5) return `<div class="group"><span>${html(input.label)}</span>${segments('pick', input.options!.map(option => [option, input.names?.[option] ?? option]), String(value)).replaceAll('data-act="pick"', `data-act="pick" data-name="${html(input.name)}"`)}</div>`
    const control = input.type === 'choice' ? pick(field, [['', '—'], ...input.options!.map((option): [string, string] => [option, input.names?.[option] ?? option])], value) : input.type === 'number' ? box(field, 'number', value)
      : `<textarea class="field" data-field="${field}" rows="2" maxlength="2000">${html(value)}</textarea>`
    return group(`${input.label}${input.required ? ' *' : ''}`, control)
  }).join('')
  const hours = !!retry && retry.every % 60 === 0
  return `<div class="panel-head"><h2>${html(say('flowStep').replace('{n}', String(at)))}</h2><div class="mini-actions">${button('up', 'up', say('flowUp'), at === 1 ? 'disabled' : '', 'square subtle')}${button('down', 'down', say('flowDown'), at === draft!.steps.length ? 'disabled' : '', 'square subtle')}${button('drop', 'trash', say('flowDrop'), '', 'square subtle danger')}</div></div>
    <div class="form"><div class="app-head">${art(step.app, app?.kind)}<div><b>${html(app?.title ?? step.app)}</b><small>${html(app?.summary)}</small></div></div>${inputs}
    ${at > 1 && app?.inputs.some(input => input.type === 'text') ? `<p class="hint">${html(say('flowResultHint'))}</p>` : ''}${app?.account && app.account.state !== 'ready' ? `<div class="group-line"><span>${html(serviceName(app.account.service))}</span><button class="btn" data-act="addFor" data-id="${html(app.account.service)}">${html(say('homeFix'))}</button></div>` : ''}
    ${at > 1 ? `<div class="group"><span>${html(say('flowOn'))}</span>${segments('on', [['done', say('onDone')], ['failed', say('onFailed')], ['always', say('flowAlways')]], step.on)}</div>` : ''}
    ${at === 1 && app?.changes ? `<section class="retry-group">${app.limit ? `<div class="group-line"><strong>${html(say('flowTrust'))}</strong>${toggle('trust', draft!.trusted, say('flowTrust'))}</div><p class="hint">${html(draft!.trusted ? app.limit : say('flowAsks'))}</p>` : `<p class="hint">${html(say('flowAsks'))}</p>`}</section>` : ''}
    <section class="retry-group">${app?.repeats === false ? `<p class="hint">${html(say('flowNoRetry'))}</p>` : `<div class="group-line"><strong>${html(say('flowRetry'))}</strong>${toggle('retry', !!retry, say('flowRetry'))}</div>
    ${retry ? `<div class="group"><span>${html(say('flowGap'))}</span><div class="pair">${box('gap', 'number', hours ? retry.every / 60 : retry.every, `min="${hours ? 1 : 10}" max="${hours ? 24 : 1440}"`)}${pick('unit', [['minutes', say('flowMinutes')], ['hours', say('flowHour')]], hours ? 'hours' : 'minutes')}</div></div>
    <div class="group"><span>${html(say('flowUntil'))}</span><div class="pair">${box('until', 'number', retry.hours, 'min="1" max="144"')}<span class="unit">${html(say('flowHour'))}</span></div></div>` : ''}`}</section></div>`
}

const picker = () => `<div class="panel-head"><h2>${html(say('flowPick'))}</h2>${button('close', 'close', say('flowCancel'), '', 'square subtle')}</div>
  <div class="choices">${state.apps.map(app => `<button data-act="add" data-id="${html(app.id)}">${art(app.id, app.kind)}<span class="node-copy"><b>${html(app.title)}</b><small>${html(app.summary)}</small></span>${icon('plus', 18)}</button>`).join('')}</div>`

function runsPanel() {
  const runs = row()?.runs ?? [], shown = runs[run]
  if (!shown) return `<div class="blank no-history">${pose(curious)}<h2>${html(say('flowNoRuns'))}</h2></div>`
  return `<div class="panel-head"><h2>${html(say('flowRuns'))}</h2></div><ol class="log">${runs.map(({ mark, ok, title, started }, n) => `<li><button data-act="log" data-at="${n}" aria-pressed="${n === run}"><b class="${ok ? 'ok' : 'error'}">${mark}</b><span>${html(title)}</span><time>${html(short(started))}</time></button></li>`).join('')}</ol><div class="result">${rich(shown.text)}</div>`
}

function render(focus?: string) {
  if (draft && open && !row() && view !== 'list') { draft = undefined; view = 'list' }
  document.documentElement.lang = state.language
  const old = document.activeElement as HTMLElement | null, kept = view === workspace.dataset.view
  const scrolls = ['.canvas', '.inspector', '.flows', '.scroll', '.drawer section'].map(name => [name, $(name)?.scrollTop ?? 0] as const)
  const key = old?.dataset.field ? `[data-field="${CSS.escape(old.dataset.field)}"]` : old?.id ? `#${old.id}` : old?.dataset.act ? ['act', 'id', 'key', 'at'].filter(name => old.dataset[name] !== undefined).map(name => `[data-${name}="${CSS.escape(old.dataset[name]!)}"]`).join('') : ''
  const caret = old instanceof HTMLInputElement && ['text', 'search'].includes(old.type) ? old.selectionStart : undefined
  workspace.dataset.view = view
  const unfolded = [...document.querySelectorAll<HTMLElement>('details[open]')].map(run => run.dataset.key)
  const screens = { home: homeScreen, list: listScreen, apps: appsScreen, links: linksScreen, settings: settingsScreen, edit: detailScreen, runs: detailScreen }
  menu.innerHTML = side()
  page.innerHTML = screens[view]()
  if (view === 'home') settle()
  talk?.render()
  for (const run of document.querySelectorAll('details')) run.open = unfolded.includes(run.dataset.key)
  if (kept) for (const [name, top] of scrolls) $(name)?.scrollTo(0, top)
  const next = focus || (kept && key) ? $(focus || key) : undefined
  next?.focus({ preventScroll: !focus })
  if (caret !== undefined && caret !== null && next instanceof HTMLInputElement) next.setSelectionRange(caret, caret)
}

function edit(id: string, fresh?: string) {
  open = id
  const now = row()
  draft = now ? {
    name: now.name ?? '', when: now.time, late: now.late, onlyChanges: now.onlyChanges, trusted: now.trusted,
    steps: now.steps.map(({ app, inputs, on, retry }) => ({ app, inputs, on: on ?? 'done', retry })),
  } : { name: '', when: { type: 'daily', time: '09:00' }, late: 'run', onlyChanges: false, trusted: false, steps: [] }
  draft = structuredClone(draft)
  clean = JSON.stringify(draft)
  if (fresh) draft.steps.push(step(fresh))
  at = draft.steps.length ? 1 : 0
  insert = undefined
  view = 'edit'
  render(now ? '.node.selected' : '#name')
}
const step = (id: string): DraftStep => {
  const app = appOf(id), later = !!draft?.steps.length
  return { app: id, inputs: Object.fromEntries((app?.inputs ?? []).map(input => [input.name, later && app?.kind === 'message' && input.name === 'message' ? '{result}' : input.required && input.options ? input.options[0]! : ''])), on: later && app?.kind === 'message' ? 'always' : 'done', retry: later && app?.kind === 'message' ? { every: 10, hours: 24 } : undefined }
}

async function save() {
  const flow = draft!
  if (!flow.steps.length) { insert = 0; return render('[data-act="add"]') }
  for (const [n, { app, inputs }] of flow.steps.entries()) {
    const missing = appOf(app)?.inputs.find(input => input.required && String(inputs[input.name] ?? '').trim() === '')
    if (missing) { at = n + 1; insert = undefined; render(`[data-field="input:${missing.name}"]`); return notify(say('flowNeeds').replace('{name}', missing.label)) }
  }
  const again = (retry?: Retry) => retry && { every_minutes: retry.every, for_hours: retry.hours }
  const [first, ...then] = flow.steps
  const sent = JSON.stringify(flow)
  const result = await bridge.save(open || undefined, {
    name: flow.name, app: first!.app, inputs: first!.inputs, when: flow.when, late: flow.late, only_changes: flow.onlyChanges, without_asking: flow.trusted, retry: again(first!.retry),
    then: then.map(({ app, inputs, on, retry }) => ({ app, inputs, on, retry: again(retry) })),
  })
  if (!result.ok) return notify(result.text)
  open = result.text
  clean = sent
  state = await bridge.state()
  render()
  notify(say('flowSaved'))
}

function change(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
  const field = control.dataset.field, { value } = control
  if (!field || !draft) return
  const number = Number(value), current = draft.steps[at - 1], when = draft.when as unknown as Record<string, unknown>
  if (field === 'name') draft.name = value
  else if (field === 'type') {
    const time = 'time' in draft.when ? draft.when.time : '09:00', soon = new Date(Date.now() + 3_600_000)
    const two = (n: number) => String(n).padStart(2, '0')
    draft.when = value === 'once' ? { type: 'once', at: `${soon.getFullYear()}-${two(soon.getMonth() + 1)}-${two(soon.getDate())}T${two(soon.getHours())}:${two(soon.getMinutes())}` } : value === 'hours' ? { type: 'hours', every: 3 }
      : value === 'weekly' ? { type: 'weekly', days: [1], time } : value === 'monthly' ? { type: 'monthly', day: 1, time } : { type: 'daily', time }
    return render()
  } else if (field === 'at' || field === 'time') { if (!value) return; when[field] = value }
  else if (field === 'day' || field === 'every') when[field] = number
  else if (current && field.startsWith('input:')) current.inputs[field.slice(6)] = value
  else if (current?.retry && field === 'until') current.retry.hours = number
  else if (current?.retry && (field === 'gap' || field === 'unit')) {
    const hours = $<HTMLSelectElement>('[data-field="unit"]')!.value === 'hours'
    if (field === 'unit') { current.retry.every = hours ? 180 : 30; return render() }
    // The unit must not change under the user's hands while typing.
    current.retry.every = number * (hours ? 60 : 1)
  }
  $('.canvas')!.innerHTML = (() => { try { return chain() } catch { return $('.canvas')!.innerHTML /* Halfway through typing a time. */ } })()
  $<HTMLButtonElement>('#save')!.disabled = !dirty()
  const runner = $<HTMLButtonElement>('#run')
  if (runner) runner.disabled = dirty()
}
workspace.addEventListener('input', event => {
  const control = event.target as HTMLInputElement
  if (control.id === 'search') { search = control.value; render() } else if (control.tagName !== 'SELECT') change(control)
})
workspace.addEventListener('change', event => { if ((event.target as HTMLElement).tagName === 'SELECT') change(event.target as HTMLSelectElement) })
workspace.addEventListener('submit', event => {
  event.preventDefault()
  const form = event.target as HTMLFormElement, fields = new FormData(form), submit = form.querySelector<HTMLButtonElement>('.primary')!
  submit.disabled = true
  const read = (name: string) => String(fields.get(name) ?? '')
  void bridge.saveAccount({ id: form.dataset.id || undefined, service: read('service'), tag: read('tag'), user: read('user'), password: read('password') }).then(async ({ ok, text }) => {
    submit.disabled = false
    notify(text)
    if (!ok) return
    // The password must not stay in the window either.
    form.reset()
    const before = new Set(state.accounts.map(({ id }) => id))
    state = await bridge.state()
    picked = state.accounts.find(({ id }) => !before.has(id))?.id ?? (form.dataset.id || picked)
    adding = undefined
    editing = false
    render()
  })
})

workspace.addEventListener('click', event => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-act]')
  if (!target || target.disabled) return
  const { act, id = '', key = '' } = target.dataset, n = Number(target.dataset.at), current = draft?.steps[at - 1]
  switch (act) {
    case 'screen': return leave(() => { draft = drawer = undefined; week = 0; view = key as Page; search = ''; adding = undefined; editing = false; render('h1') })
    case 'links': view = 'links'; picked = id; adding = undefined; editing = false; return render()
    case 'addFor': return leave(() => {
      draft = undefined
      const mine = state.accounts.find(account => account.service === id)
      view = 'links'; search = ''; kind = 'all'; editing = false; picked = mine?.id ?? ''; adding = mine ? undefined : { service: id }
      render()
    })
    case 'addAccount': adding = { service: id }; editing = false; return render(id ? '[name="user"]' : '[name="service"]')
    case 'account': picked = id; adding = undefined; editing = false; return render()
    case 'editAccount': editing = true; return render('[name="user"]')
    case 'closeAccount': adding = undefined; editing = false; return render()
    case 'kind': kind = key as typeof kind; return render()
    case 'allow': return bridge.allow(id, { app: key }, target.getAttribute('aria-checked') !== 'true')
    case 'direct': return bridge.allow(id, 'direct', target.getAttribute('aria-checked') !== 'true')
    case 'openAccount': return bridge.account(id, 'open')
    case 'removeAccount': return ask(say('accountForgetAsk').replace('{name}', named(state.accounts.find(account => account.id === id)!)), say('accountForget'), () => bridge.account(id, 'remove'))
    case 'set': return bridge.set(id as 'brain', key)
    case 'switch': return bridge.set(id as 'stayAwake', target.getAttribute('aria-checked') !== 'true')
    case 'distrust': return ask(say('setForget'), say('setForgetDo'), () => bridge.tell('forget'))
    case 'browser': case 'browserMenu': case 'update': return bridge.tell(act)
    case 'start': {
      const app = appOf(id)!, inputs: Record<string, string> = {}
      for (const { name, label, required } of app.inputs) {
        const control = $<HTMLInputElement>(`[data-run="${name}"]`), value = control?.value.trim() ?? ''
        if (!value && required) { control?.focus(); return notify(say('flowNeeds').replace('{name}', label)) }
        inputs[name] = value
      }
      return bridge.runApp(id, inputs)
    }
    case 'filter': filter = key; return render()
    case 'sort':
      // The latest result is the interesting one, so that column starts from the end.
      rising = sort === key ? !rising : key !== 'last'
      sort = key as typeof sort
      return render()
    case 'one': drawer = { day: Number(key), item: id }; return render('.drawer [data-act="shut"]')
    case 'one-of': drawer = { day: Number(key), item: id, from: true, still: true }; return render('.drawer [data-act="shut"]')
    case 'day-all': drawer = { day: Number(key), still: !!drawer }; return render('.drawer [data-act="shut"]')
    case 'shut': return shut()
    case 'to-now': toWeek(0); return $('#weeks')?.focus()
    case 'to-app': drawer = undefined; chosen = id; view = 'apps'; return render('h1')
    case 'again': {
      // Back to today, where it shows that it runs.
      const start = () => { bridge.act(id, 'run'); drawer = undefined; toWeek(0); render('#weeks') }
      return state.rows.find(row => row.id === id)?.acts ? ask(say('dayAgainAsk'), say('flowRun'), start) : start()
    }
    case 'folder': case 'reload': return bridge.tell(act)
    case 'practise': return bridge.runApp(id)
    case 'pick': { draft!.steps[at - 1]!.inputs[target.dataset.name!] = key; return render() }
    case 'new': return edit('')
    case 'make': return edit('', id)
    case 'app': chosen = id; return render()
    case 'edit': drawer = undefined; return edit(id)
    case 'history': open = id; draft = undefined; run = n || 0; view = 'runs'; return render()
    case 'tab-edit': return view === 'edit' ? undefined : edit(open)
    case 'tab-runs': return view === 'runs' ? undefined : leave(() => { draft = undefined; run = 0; view = 'runs'; render() })
    case 'log': run = n; return render()
    case 'back': return leave(() => { draft = undefined; view = 'list'; render('h1') })
    case 'power': return bridge.act(id, state.rows.find(row => row.id === id)?.state === 'off' ? 'on' : 'off')
    case 'run':
      bridge.act(id, 'run')
      // What happens next is worth watching, so the steps come up with their marks.
      if (view !== 'edit') return
      draft = undefined
      run = 0
      view = 'runs'
      return render()
    case 'stop': return bridge.act(id, act)
    case 'delete': return ask(say('flowDeleteAsk'), say('removeSchedule'), () => { bridge.act(open, 'remove'); draft = undefined; view = 'list'; render('h1') })
    case 'save': return void save()
  }
  if (!draft) return
  switch (act) {
    case 'node': at = n; insert = undefined; break
    case 'insert': insert = n; break
    case 'close': insert = undefined; break
    case 'add': draft.steps.splice(insert!, 0, step(id)); at = insert! + 1; insert = undefined; draft.trusted &&= at !== 1; break
    case 'drop': draft.steps.splice(at - 1, 1); draft.trusted &&= at !== 1; at = Math.min(at, draft.steps.length); break
    case 'up': case 'down': {
      const to = act === 'up' ? at - 2 : at
      draft.steps.splice(to, 0, draft.steps.splice(at - 1, 1)[0]!)
      if (Math.min(at - 1, to) === 0) draft.trusted = false
      at = to + 1
      break
    }
    case 'late': draft.late = key as 'run' | 'skip'; break
    case 'onlyNew': draft.onlyChanges = !draft.onlyChanges; break
    case 'trust': draft.trusted = !draft.trusted; break
    case 'on': current!.on = key as DraftStep['on']; break
    case 'retry': current!.retry = current!.retry ? undefined : { every: 180, hours: 24 }; break
    case 'day': {
      if (draft.when.type !== 'weekly') return
      const day = Number(key), { days } = draft.when, next = days.includes(day) ? days.filter(d => d !== day) : [...days, day].sort()
      if (next.length) draft.when.days = next
    }
  }
  render()
})
const swiped = swiper()
workspace.addEventListener('wheel', event => {
  if (!(event.target as HTMLElement).closest('#weeks') || event.ctrlKey) return
  event.preventDefault()
  const way = swiped(event.timeStamp, event.deltaY * (event.deltaMode ? 30 : 1))
  if (way) toWeek(week + way)
}, { passive: false })
workspace.addEventListener('click', event => {
  const target = event.target as HTMLElement, low = target.closest<HTMLElement>('.ahead section')
  if (low && !target.closest('button')) toWeek(Number(low.dataset.week))
  if (target.classList.contains('drawer')) shut()
})
workspace.addEventListener('keydown', event => {
  const target = event.target as HTMLElement
  if (event.key === 'Escape' && drawer && view === 'home' && target.closest('.page')) { event.stopPropagation(); return shut() }
  const way = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[event.key]
  if (!target.closest('#weeks') || (!way && event.key !== 'Home')) return
  event.preventDefault()
  toWeek(way ? week + way : 0)
  // What had the focus may be on a week that is gone.
  $('#weeks')!.focus({ preventScroll: true })
})
addEventListener('resize', () => { if (view === 'home') settle() })
document.addEventListener('keydown', event => {
  if (view === 'edit' && (event.metaKey || event.ctrlKey) && event.key === 's') { event.preventDefault(); if (dirty()) void save() }
})

bridge.onState(next => {
  const known = state.rows.map(({ id }) => id), made = next.rows.filter(({ id }) => !known.includes(id))
  state = next
  if (made.length) {
    fresh = { ids: made.map(({ id }) => id), at: Date.now() }
    // What was just made has to be seen, so the calendar goes to the week of its first run.
    const { due } = made[0]!, now = new Date(), first = due ? Math.floor(Math.max(0, new Date(due).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay()).getTime()) / 604_800_000) : ahead
    if (first < ahead && !drawer) week = first
  }
  // Someone typing a key or a message must not lose it because a schedule moved on.
  if ([...document.querySelectorAll<HTMLInputElement>('form.connect input, [data-run]')].some(input => input.tagName === 'INPUT' && input.value)) return
  render()
})
setInterval(() => { if (view === 'list' || view === 'home') render() }, 20_000)
/** What is on screen, for the talk beside it. */
function lookNow() {
  if (view === 'edit' || view === 'runs') return { page: 'flow' as const, id: open || undefined, label: row()?.title ?? say('flowNew'), icon: 'flow' as const }
  const [, name, look] = pages.find(([key]) => key === view)!
  // In English it stands in the middle of a sentence.
  if (view === 'home') return { page: view, name: weekName(), label: weekName().replace(/^(This|Next|Last)\b/, word => word.toLowerCase()), icon: 'calendar' as const }
  return { page: view, id: view === 'apps' ? chosen || undefined : undefined, label: say(name), icon: look }
}
let talk: Awaited<ReturnType<typeof mountTalk>> | undefined
render()
talk = await mountTalk(workspace, page, {
  language: () => state.language, say, look: lookNow, rows: () => state.rows, openFlow: id => leave(() => edit(id)),
  resized: () => { if (view === 'home') settle() },
  brain: () => ({ codex: 'Codex', claude: 'Claude Code' })[state.settings.brain!] ?? '',
})
document.addEventListener('week', () => talk!.render())
bridge.onTalkTo(() => talk!.show())
bridge.onShowRun((id, started) => leave(() => {
  draft = undefined
  open = id
  run = Math.max(0, row()?.runs.findIndex(run => run.started === started) ?? 0)
  view = 'runs'
  render()
}))
// Covered, minimized or on another desktop, Zap goes back to the user's desktop.
document.addEventListener('visibilitychange', () => bridge.seen(!document.hidden))
bridge.seen(!document.hidden)
