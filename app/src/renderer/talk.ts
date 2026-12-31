import idle from '../../../design/voice/poses/idle.svg?raw'
import listening from '../../../design/voice/poses/listening.svg?raw'
import notice from '../../../design/voice/poses/notice.svg?raw'
import thinking from '../../../design/voice/poses/thinking.svg?raw'
import type { BoardRow } from '../core/board'
import type { Question, TalkBridge } from '../core/bridge'
import type { Language, TextKey } from '../core/catalog'
import type { Look } from '../core/look'
import { silence, type Line, type TalkView } from '../core/talks'
import { art, icon, type IconName } from './boardArt'
import { draw, questionWords, stepWords } from './words'
import './talk.css'

declare global { interface Window { zapTalk: TalkBridge } }

/** What the talk needs from the dashboard around it. */
export interface Surroundings {
  language(): Language
  say(key: TextKey): string
  /** The name of the program that answers. */
  brain(): string
  /** What is on screen next to the talk, and what the user calls it. */
  look(): Look & { label: string; icon: IconName }
  rows(): BoardRow[]
  openFlow(id: string): void
  /** The page has become wider or narrower. */
  resized(): void
}

const mostSteps = 4
const kept = 'talk'

/** The talk beside a page of the dashboard, and Zap at the foot of the menu, who opens it. */
export async function mountTalk(workspace: HTMLElement, page: HTMLElement, around: Surroundings) {
  const { say } = around, bridge = window.zapTalk
  const panel = document.createElement('aside'), corner = document.createElement('button')
  panel.className = 'talk-panel'
  corner.className = 'talk-zap'
  corner.type = 'button'
  page.before(panel)
  workspace.append(corner)
  const button = (act: string, name: IconName) => `<button type="button" data-do="${act}">${icon(name)}</button>`
  panel.innerHTML = `<header><h2></h2>${button('new', 'plus')}${button('old', 'history')}${button('wide', 'widen')}${button('fold', 'close')}</header>
    <div class="old-talks"></div>
    <div class="talk-now"><div class="thread" role="log"></div>
      <div class="buddy"><button type="button" data-do="fold"></button><span role="status"></span><small></small></div>
      <form><span class="about"><i></i><span></span><button type="button" data-do="blind">${icon('close', 14)}</button></span><textarea rows="1" maxlength="8000"></textarea><button class="send"></button></form></div>
    <div class="undo" role="status" hidden><span></span><button type="button" data-do="undo"></button></div>`
  const $ = <T extends HTMLElement = HTMLElement>(name: string) => panel.querySelector<T>(name)!
  const thread = $('.thread'), form = $<HTMLFormElement>('form'), box = $<HTMLTextAreaElement>('textarea'), send = $<HTMLButtonElement>('.send'), buddy = $('.buddy > button')

  let view: TalkView = await bridge.talk()
  let open = false, wide = false, listing = false
  try { ({ open = false, wide = false } = JSON.parse(localStorage.getItem(kept) ?? '{}')) } catch { /* The first time. */ }
  /** An answer came while the talk was folded. */
  let unread = false
  /** The screen that the user does not want to talk about. */
  let blind = ''
  let peek: string | undefined, sent = '', undo: ReturnType<typeof setTimeout> | undefined

  const remember = () => localStorage.setItem(kept, JSON.stringify({ open, wide }))
  const busy = () => view.working || !!view.question
  const screen = () => { const look = around.look(); return { ...look, key: [look.page, look.id, look.name].join('/') } }

  // --- Times

  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  const daysAgo = (at: Date) => Math.round((new Date(new Date().toDateString()).getTime() - new Date(at.toDateString()).getTime()) / 86_400_000)
  const clock = (at: Date) => at.toLocaleTimeString(around.language(), { hour: 'numeric', minute: '2-digit' })
  const dayName = (at: Date) => {
    const ago = daysAgo(at), words = ago < 2 ? new Intl.RelativeTimeFormat(around.language(), { numeric: 'auto' }).format(-ago, 'day') : at.toLocaleDateString(around.language(), { month: 'long', day: 'numeric' })
    return words[0]!.toUpperCase() + words.slice(1)
  }
  const ago = (when: string) => {
    const at = new Date(when), minutes = Math.max(0, Math.round((Date.now() - at.getTime()) / 60_000)), units = new Intl.RelativeTimeFormat(around.language(), { numeric: 'auto' })
    return !sameDay(at, new Date()) ? clock(at) : minutes < 1 ? units.format(0, 'second') : minutes < 60 ? units.format(-minutes, 'minute') : units.format(-Math.floor(minutes / 60), 'hour')
  }

  // --- The thread

  const make = (name: string, ...children: (Node | string)[]) => { const part = document.createElement('div'); part.className = name; part.append(...children); return part }
  const picture = (html: string) => { const part = document.createElement('template'); part.innerHTML = html; return part.content.firstElementChild! }
  const press = (words: string, act: () => void, look = '') => { const part = document.createElement('button'); part.type = 'button'; part.className = look; part.textContent = words; part.addEventListener('click', act); return part }

  function lineParts(line: Line) {
    if (line.from === 'me') return make('me', line.text)
    if (line.stopped) return make('mark', say('talkStopped'))
    if (line.failure || line.failed) return make('it bad', picture(icon('warning', 17)), make('', ...draw(line.failure ? say(line.failure) : line.text, bridge.openLink)))
    return make('it', ...draw(line.text, bridge.openLink))
  }

  /** A workflow that Zap has just made. */
  function madeCard(row: BoardRow) {
    const card = press('', () => around.openFlow(row.id), 'made'), first = row.steps[0]!, next = row.next ?? row.due
    const name = document.createElement('b'), when = document.createElement('small')
    name.textContent = row.title
    when.textContent = [row.when, next && new Date(next).toLocaleString(around.language(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ')
    card.append(picture(art(first.app, first.kind)), make('', name, when), picture(icon('chevron')))
    return card
  }

  function questionCard(question: Question) {
    const words = questionWords(question, say), title = document.createElement('h3'), card = make('offer', title)
    title.textContent = words.title
    if (question.plan) {
      const step = (drawing: string, name: string, note: string) => { const text = document.createElement('small'); text.textContent = note; return make('step', picture(drawing), make('', name, text)) }
      card.append(make('plan', step(art('start'), question.name, ''), ...question.plan.map(({ app, kind, title, note }) => step(art(app, kind), title, note))))
    } else card.append(make('what', words.about), make('where', words.host))
    if (words.note) card.append(make('note', words.note))
    const yes = press(question.plan ? say('talkMake') : words.yes, () => bridge.decide('once'), words.always ? 'btn' : 'btn primary')
    const choices = [...words.always ? [press(words.always, () => bridge.decide('always'), 'btn primary')] : [], yes, press(words.no, () => bridge.decide('no'), 'btn')]
    choices[words.always && !words.sudden ? 0 : choices.length - 1]!.dataset.first = ''
    card.append(make('choices', ...choices))
    return card
  }

  const ideas: Record<Look['page'], TextKey[]> = {
    home: ['talkIdeaMake', 'talkIdeaNext', 'talkIdeaResults'], list: ['talkIdeaMake', 'talkIdeaNext', 'talkIdeaResults'], flow: ['talkIdeaFail', 'talkIdeaRuns'],
    apps: ['talkIdeaApps', 'talkIdeaMake'], links: ['talkIdeaLinks', 'talkIdeaNext'], settings: ['talkIdeaNext', 'talkIdeaMake'],
  }
  function beginning() {
    const { back } = view, parts: Node[] = []
    if (back) {
      const card = press('', () => { bridge.act('resume'); box.focus() }, 'resume'), name = document.createElement('b'), about = document.createElement('small')
      name.textContent = say('talkResume')
      about.textContent = `${back.name} · ${ago(back.at)}`
      card.append(picture(icon('restore')), make('', name, about))
      parts.push(card)
    }
    parts.push(make('it', say(back?.late ? 'talkLate' : 'talkStart')), ...ideas[screen().page].map(key => press(say(key), () => {
      box.value = say(key)
      typed()
      box.focus()
    }, 'idea')))
    return make('beginning', ...parts)
  }

  /** What is on screen, by what it shows. A part that stays the same is not drawn again, so a selection in it stays too. */
  let drawn = new Map<string, HTMLElement>()
  const arriving = make('it')
  function showThread() {
    const parts = new Map<string, HTMLElement>(), language = around.language(), stuck = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 60
    const add = (key: string, draws: () => HTMLElement) => parts.set(key, drawn.get(key) ?? draws())
    const { lines, working, steps, question } = view
    if (!lines.length) add(`new ${language} ${screen().page} ${JSON.stringify(view.back)}`, beginning)
    lines.forEach((line, n) => {
      const at = new Date(line.at), before = lines[n - 1]
      if (before ? at.getTime() - Date.parse(before.at) >= silence : !sameDay(at, new Date())) add(`time ${line.at}`, () => make('mark', `${sameDay(at, new Date()) ? '' : `${dayName(at)} `}${clock(at)}`))
      add(`line ${view.id} ${line.at} ${line.from} ${language}`, () => {
        const part = lineParts(line)
        // The words were there already while they were arriving.
        if (line.from === 'zap' && drawn.has('arriving')) part.classList.add('still')
        return part
      })
      for (const id of line.made ?? []) {
        const row = around.rows().find(row => row.id === id)
        if (row) add(`made ${id} ${row.title} ${row.when} ${row.due} ${language}`, () => madeCard(row))
      }
    })
    // Waiting for the user, Zap does nothing.
    if (working && !question) {
      const latest = steps.slice(-mostSteps)
      add(`steps ${language} ${JSON.stringify(latest)} ${peek ? 1 : 0}`, () => make('steps still', ...(latest.length ? latest : [undefined]).map((step, n) => {
        const now = n >= latest.length - 1
        return make(now ? 'now' : '', picture(icon(now ? 'spin' : 'check', 16)), step ? stepWords(step, say) : say('statusThinking'))
      })))
      if (view.answer) {
        arriving.replaceChildren(...draw(view.answer, bridge.openLink))
        parts.set('arriving', arriving)
      }
      if (peek) add('peek', () => {
        const look = press('', () => bridge.openBrowser(), 'peek'), image = document.createElement('img')
        image.alt = ''
        look.title = say('peek')
        look.setAttribute('aria-label', say('peek'))
        look.append(image)
        return look
      }).get('peek')!.querySelector('img')!.src = peek
    }
    if (question) add(`question ${language} ${JSON.stringify(question)}`, () => questionCard(question))
    const wanted = [...parts.values()]
    for (const old of [...thread.children]) if (!wanted.includes(old as HTMLElement)) old.remove()
    wanted.forEach((part, n) => { if (thread.children[n] !== part) thread.insertBefore(part, thread.children[n] ?? null) })
    drawn = parts
    if (stuck) thread.scrollTop = thread.scrollHeight
  }

  function showTalks() {
    const scrolled = $('.old-talks').scrollTop, rows: Node[] = []
    let day = ''
    for (const talk of view.talks) {
      const mine = talk.id === view.id, name = document.createElement('b'), about = document.createElement('small'), at = dayName(new Date(talk.at))
      if (at !== day) rows.push(make('since', day = at))
      name.textContent = talk.name
      if (mine && view.working) about.append(picture(icon('spin', 13)), say('statusThinking'))
      else about.textContent = [ago(talk.at), talk.last.replace(/[*`]|\s+/g, found => (found.trim() ? '' : ' '))].filter(Boolean).join(' · ')
      const pick = press('', () => {
        listing = false
        if (mine) render()
        else bridge.act('open', talk.id)
        box.focus()
      }), bin = press('', () => {
        bridge.act('remove', talk.id)
        clearTimeout(undo)
        undo = setTimeout(() => { undo = undefined; render() }, 6000)
      }, 'bin')
      pick.append(name, about)
      pick.disabled = busy() && !mine
      bin.append(picture(icon('trash', 17)))
      bin.title = say('talkDelete')
      bin.setAttribute('aria-label', `${say('talkDelete')}: ${talk.name}`)
      bin.disabled = busy() && mine
      const row = make('talk-row', pick, bin)
      row.toggleAttribute('data-now', mine)
      rows.push(row)
    }
    $('.old-talks').replaceChildren(...(rows.length ? rows : [make('none', say('talkNoOld'))]))
    $('.old-talks').scrollTop = scrolled
  }

  // --- Around it

  const poses = { idle, listening, notice, thinking }
  function mood(): [keyof typeof poses, TextKey] {
    const last = view.lines.at(-1)
    if (view.question) return ['notice', 'talkNeeds']
    if (view.working) return ['thinking', 'statusThinking']
    if (last?.from !== 'zap' || last.stopped) return ['listening', 'statusListening']
    return last.failure || last.failed ? ['thinking', 'statusFailed'] : ['idle', 'statusReady']
  }
  const label = (part: HTMLElement, words: string) => { part.title = words; part.setAttribute('aria-label', words) }
  const pose = (part: HTMLElement, name: keyof typeof poses) => { if (part.dataset.pose !== name) { part.dataset.pose = name; part.innerHTML = poses[name] } }

  function render() {
    const [stance, words] = mood(), { working, question } = view, news = Number(!!question || unread)
    workspace.classList.toggle('talking', open)
    workspace.classList.toggle('wide', open && wide)
    panel.hidden = !open
    panel.setAttribute('aria-label', say('talkPanel'))
    corner.hidden = open
    corner.toggleAttribute('data-working', working && !question)
    corner.toggleAttribute('data-news', !!news)
    if (!open) {
      const name = say(question ? 'talkNeeds' : working ? 'statusThinking' : unread ? 'statusReady' : 'talkToZap')
      const state = `${stance} ${name} ${news}`
      // The picture moves, so it must not start over each time.
      if (corner.dataset.state !== state) {
        corner.dataset.state = state
        const zap = document.createElement('i'), tag = document.createElement('span')
        zap.innerHTML = poses[question ? 'notice' : working ? 'thinking' : 'idle']
        tag.textContent = name
        corner.replaceChildren(zap, tag, ...news ? [Object.assign(document.createElement('em'), { textContent: String(news) })] : [])
        corner.setAttribute('aria-label', name)
      }
      return
    }
    const old = listing && !wide
    panel.dataset.show = wide ? 'both' : old ? 'old' : 'now'
    $('h2').textContent = old ? say('talkOld') : view.name ?? say('talkNew')
    const fresh = $<HTMLButtonElement>('[data-do=new]')
    fresh.disabled = busy() || !view.id
    label(fresh, say(busy() ? 'talkWait' : 'talkNew'))
    label($('[data-do=old]'), say('talkOld'))
    $('[data-do=old]').setAttribute('aria-pressed', String(old))
    const size = $('[data-do=wide]')
    if (size.dataset.wide !== String(wide)) { size.dataset.wide = String(wide); size.innerHTML = icon(wide ? 'narrow' : 'widen') }
    label(size, say(wide ? 'talkNarrow' : 'talkWide'))
    label($('header [data-do=fold]'), say('talkFold'))
    label(buddy, say('talkFold'))
    pose(buddy, stance)
    buddy.toggleAttribute('data-working', working && !question)
    $('.buddy span').textContent = say(words)
    $('.buddy small').textContent = around.brain()
    const look = screen(), about = $('.about')
    about.hidden = blind === look.key
    if (about.dataset.key !== look.icon) { about.dataset.key = look.icon; $('.about > i').innerHTML = icon(look.icon, 15) }
    $('.about > span').textContent = say('talkLook').replace('{name}', () => look.label)
    label($('[data-do=blind]'), say('talkNoLook'))
    box.placeholder = say('messagePlaceholder')
    box.setAttribute('aria-label', say('messagePlaceholder'))
    const stops = working && !box.value.trim()
    if (send.dataset.stops !== String(stops)) { send.dataset.stops = String(stops); send.innerHTML = icon(stops ? 'stop' : 'send') }
    label(send, say(stops ? 'stop' : 'send'))
    send.toggleAttribute('data-on', stops || !!box.value.trim())
    $('.undo').hidden = !undo
    $('.undo span').textContent = say('talkDeleted')
    $('[data-do=undo]').textContent = say('talkUndo')
    if (!old) showThread()
    if (old || wide) showTalks()
  }

  function show(on = true) {
    if (open !== on) {
      open = on
      // Words that nobody sees must not keep an old talk going.
      bridge.drafting(on && !!box.value.trim())
      panel.classList.toggle('opening', on)
      remember()
    }
    if (on) unread = false
    render()
    around.resized()
    if (on) {
      thread.scrollTop = thread.scrollHeight
      focus()
    } else corner.focus()
  }
  const focus = () => (view.question ? thread.querySelector<HTMLElement>('[data-first]') : box)?.focus()

  function typed() {
    bridge.drafting(!!box.value.trim())
    render()
  }

  corner.addEventListener('click', () => show())
  box.addEventListener('input', typed)
  box.addEventListener('keydown', event => {
    // This key belongs to the Korean, Japanese or Chinese word that is being put together.
    if (event.isComposing) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (event.altKey) return void document.execCommand('insertText', false, '\n')
      if (box.value.trim()) form.requestSubmit()
    } else if (event.key === 'ArrowUp' && !box.value && sent) {
      event.preventDefault()
      box.value = sent
      typed()
    }
  })
  form.addEventListener('submit', event => {
    event.preventDefault()
    // The dashboard has forms of its own.
    event.stopPropagation()
    const words = box.value.trim(), { page, id, name, key } = screen()
    box.focus()
    if (!words) return bridge.act('stop')
    sent = words
    box.value = ''
    listing = false
    bridge.drafting(false)
    thread.scrollTop = thread.scrollHeight
    bridge.send(words, blind === key ? undefined : { page, id, name })
  })
  panel.addEventListener('click', event => {
    const act = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-do]')?.dataset.do
    if (act === 'fold') show(false)
    else if (act === 'new') { listing = false; bridge.act('new'); box.focus() }
    else if (act === 'old') { listing = !listing; render() }
    else if (act === 'wide') { wide = !wide; listing = false; remember(); render(); around.resized() }
    else if (act === 'blind') { blind = screen().key; render(); box.focus() }
    else if (act === 'undo') { clearTimeout(undo); undo = undefined; bridge.act('undo') }
  })
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return
    // The first press ends the work, and the next one folds the talk.
    if (view.working) bridge.act('stop')
    else show(false)
  })

  bridge.onTalk(next => {
    const before = view, asked = JSON.stringify(next.question) !== JSON.stringify(before.question)
    view = next
    if (before.working && !next.working && !open) unread = true
    if (!before.working && next.working) peek = undefined
    // A question out of the blue, such as one about something just done in the dashboard, comes up by itself.
    // While Zap works on something, the user folded the talk on purpose. Then he only shows that he needs them.
    if (asked && next.question && !next.working && !open) return show()
    render()
    if (asked && open && (panel.contains(document.activeElement) || document.activeElement === document.body)) focus()
  })
  bridge.onTyping(words => {
    view.answer = words
    if (open) render()
  })
  bridge.onPeek(next => {
    peek = next
    if (open) render()
  })
  render()
  return { show, render }
}
