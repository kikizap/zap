import balloonArt from '../../../design/voice/poses/balloon.svg?raw'
import idle from '../../../design/voice/poses/idle.svg?raw'
import listening from '../../../design/voice/poses/listening.svg?raw'
import notice from '../../../design/voice/poses/notice.svg?raw'
import ready from '../../../design/voice/poses/ready.svg?raw'
import thinking from '../../../design/voice/poses/thinking.svg?raw'
import type { Bridge, BrainName, TalkBridge } from '../core/bridge'
import { text, type TextKey } from '../core/catalog'
import { format, isBrief } from '../core/format'
import type { TalkView } from '../core/talks'
import { draw, questionWords, stepWords } from './words'

declare global { interface Window { zap: Bridge; zapTalk: TalkBridge } }

const bridge = window.zap, talk = window.zapTalk
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const bubble = find('bubble'), friend = find('friend'), line = find('line'), question = find('question')
const status = find('status'), action = find('action'), close = find('close'), resume = find('resume')
const form = find<HTMLFormElement>('form'), message = find<HTMLTextAreaElement>('message')

type Phase = 'idle' | 'notice' | 'listening' | 'thinking' | 'ready' | 'failed'
const poses: Record<Phase, string> = { idle, notice, listening, thinking, ready, failed: thinking }
const statuses: Partial<Record<Phase, TextKey>> = {
  listening: 'statusListening', thinking: 'statusThinking', ready: 'statusReady', failed: 'statusFailed',
}
const top = find('top'), who = find('who'), choose = find('choose')
const ask = find('ask')
const brainTitles: Record<BrainName, string> = { codex: 'Codex', claude: 'Claude Code' }
const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
const icons = {
  send: icon('M12 20V4m-7 7 7-7 7 7'), stop: icon('M7 7h10v10H7z'), close: icon('m6 6 12 12M6 18 18 6'),
}

find('balloon').innerHTML = balloonArt
close.innerHTML = icons.close
const flows = document.getElementById('flows') as HTMLButtonElement
flows.addEventListener('click', () => bridge.openAutomations())

let settings = await bridge.settings()
/** What is said with Zap, here or in the dashboard. */
let view: TalkView = await talk.talk()
/** Zap stands on the desktop, and not in the dashboard. */
let here = true
let open = false
/** Zap has just been called, and jumps before the bubble comes up. */
let noticing: ReturnType<typeof setTimeout> | undefined
/** An answer came while the bubble was folded. */
let unread = false
/** The result of a workflow. It is shown once and is not part of the talk. */
let result: { title: string; ok: boolean; text: string } | undefined

/** The page Zap is working on. It stays after the work, as the way to open that page. */
let peek: string | undefined
const peekButton = find('peek'), peekImage = peekButton.querySelector('img')!
talk.onPeek(picture => {
  peek = picture
  if (picture) peekImage.src = picture
  render()
})
peekButton.addEventListener('click', () => talk.openBrowser())
/** Results of schedules that nobody has opened yet. */
let news = 0
bridge.onNews(count => {
  news = count
  render()
})
/** Asking which program should answer. This comes before anything else. */
let choosing = false

function unfold() {
  if (open || noticing) return
  noticing = setTimeout(() => {
    noticing = undefined
    open = true
    unread = false
    talk.drafting(!!message.value.trim())
    render()
  }, 540)
  render()
}

/** Zap goes on with what it is doing. */
function fold() {
  clearTimeout(noticing)
  noticing = result = undefined
  open = false
  // Words that nobody sees must not keep an old talk going.
  talk.drafting(false)
  render()
}

function phase(): Phase {
  if (noticing) return 'notice'
  if (!open) return 'idle'
  if (result) return result.ok ? 'ready' : 'failed'
  if (view.working) return 'thinking'
  const last = view.lines.at(-1)
  return last?.from !== 'zap' || last.stopped ? 'listening' : last.failure || last.failed ? 'failed' : 'ready'
}

/** Shows what still has to be set up, one thing at a time. */
function welcome() {
  choosing = settings.brains.length > 1 && !settings.brain
  render()
  if (view.question) focusAnswer()
  else if (choosing) find('choose-codex').focus()
  else message.focus()
}

/** "Always" comes first. Where it is not offered, Enter must not agree by accident. */
function focusAnswer() {
  const { always, sudden } = questionWords(view.question!, key => text(key, settings.language))
  find(always && !sudden ? 'ask-always' : 'ask-no').focus()
}

function pick(brain: BrainName) {
  settings.brain = brain
  bridge.choose(brain)
  welcome()
}

let written: string | undefined
/** Unchanged words stay, so that a selection does too. */
function write(words: string, arriving: boolean) {
  if (words + arriving === written) return
  written = words + arriving
  const blocks = format(words)
  line.classList.toggle('brief', !arriving && isBrief(blocks))
  line.replaceChildren(...draw(blocks, talk.openLink))
  hint()
}
/** Fades the last line while there is more below it. */
const hint = () => line.classList.toggle('more', line.scrollHeight - line.scrollTop - line.clientHeight > 4)
line.addEventListener('scroll', hint)

/** Set while Zap has neither words nor steps to show yet. After a moment the dots turn into words. */
let quiet: ReturnType<typeof setTimeout> | undefined, slow = false
function isSlow(silent: boolean) {
  if (!silent) {
    clearTimeout(quiet)
    quiet = undefined
    slow = false
  } else quiet ??= setTimeout(() => {
    slow = true
    render()
  }, 1800)
  return slow
}

let shown: Phase | undefined, posing = ''
function render() {
  const { language } = settings, now = phase(), asking = view.question, busy = now === 'thinking'
  const say = (key: TextKey) => text(key, language)
  document.documentElement.lang = language
  document.body.dataset.phase = now
  const small = now === 'idle' || now === 'notice'
  document.body.toggleAttribute('data-working', small && view.working)
  const pose = asking && !small ? notice : poses[now === 'idle' && view.working ? 'thinking' : now]
  if (pose !== posing) friend.innerHTML = posing = pose

  const wasSmall = shown === undefined || shown === 'idle' || shown === 'notice'
  shown = now
  bubble.hidden = small
  peekButton.hidden = small || !peek
  peekButton.title = say('peek')
  peekButton.setAttribute('aria-label', say('peek'))
  const statusKey = statuses[now], last = view.lines.at(-1), step = view.steps.at(-1)
  status.textContent = statusKey ? say(statusKey) : ''
  const asked = result ? result.title : now === 'listening' ? '' : view.lines.findLast(({ from }) => from === 'me')?.text ?? ''
  question.textContent = asked
  question.hidden = !asked
  const waited = isSlow(busy && !result && !view.answer && !step)
  const words = result ? result.text
    : busy ? view.answer || (step ? stepWords(step, say) : waited ? say('lookingInto') : '…')
    : now === 'listening' ? say(settings.brains.length ? 'greeting' : 'noBrain') : last?.failure ? say(last.failure) : last?.text ?? ''
  // An answer that is still arriving keeps one size, whatever its length turns out to be.
  write(words, busy && !!view.answer)
  resume.hidden = now !== 'listening' || !view.back || choosing || !!asking
  if (view.back) resume.textContent = `${say('talkResume')}: ${view.back.name}`
  if (asking) {
    const { title, about, host, note, always, yes, no } = questionWords(asking, say)
    find('ask-title').textContent = title
    find('ask-about').textContent = about
    find('ask-host').textContent = host
    find('ask-note').hidden = !note
    find('ask-note').textContent = note ?? ''
    find('ask-always').hidden = !always
    find('ask-always').textContent = always ?? ''
    find('ask-yes').textContent = yes
    find('ask-yes').classList.toggle('plain', !!always)
    find('ask-no').textContent = no
  }
  ask.hidden = !asking
  choose.hidden = !choosing || !!asking
  for (const part of [top, line, form]) part.hidden = choosing || !!asking
  if (choosing || asking) question.hidden = true
  hint()
  who.textContent = settings.brain ? brainTitles[settings.brain] : ''
  find('choose-title').textContent = say('brainTitle')
  find('choose-about').textContent = say('brainAbout')

  message.placeholder = say('messagePlaceholder')
  message.setAttribute('aria-label', say('messagePlaceholder'))
  // While Zap is busy the button stops it, unless there is a new message to send.
  const stops = busy && !message.value.trim()
  action.innerHTML = stops ? icons.stop : icons.send
  action.setAttribute('aria-label', say(stops ? 'stop' : 'send'))
  action.classList.toggle('empty', !stops && !message.value.trim())
  flows.textContent = say('boardTitle')
  flows.title = say('openBoard')
  close.setAttribute('aria-label', say('collapse'))
  const count = news + Number(unread)
  friend.setAttribute('aria-label', say(small ? (count ? 'openNews' : 'talkToZap') : 'collapse'))
  find('news').hidden = !count
  find('news').textContent = String(count)
  friend.title = small && count ? say('openNews') : ''
  friend.setAttribute('aria-expanded', String(!small))

  if (small !== wasSmall) {
    bridge.setOpen(!small)
    if (!small) welcome()
  }
}

/** What the user wrote last, for writing it again a little differently. */
let sent = ''
form.addEventListener('submit', event => {
  event.preventDefault()
  const words = message.value
  // The next words go in here, also after a press on the button.
  message.focus()
  if (!words.trim()) return talk.act('stop')
  sent = words.trim()
  message.value = ''
  result = undefined
  talk.drafting(false)
  talk.send(words)
})
message.addEventListener('input', () => {
  talk.drafting(!!message.value.trim())
  render()
})
message.addEventListener('keydown', event => {
  // This Enter or arrow belongs to the Korean, Japanese or Chinese word that is being put together.
  if (event.isComposing) return
  // Shift starts a new line by itself. Option does so in many Mac apps, but not in a web page.
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    if (event.altKey) return void document.execCommand('insertText', false, '\n')
    // Stopping takes the button or Esc, so a stray Enter does not end the work.
    if (message.value.trim()) form.requestSubmit()
  } else if (event.key === 'ArrowUp' && !message.value && sent) {
    event.preventDefault()
    message.value = sent
    render()
  }
})
close.addEventListener('click', fold)
resume.addEventListener('click', () => {
  talk.act('resume')
  message.focus()
})
talk.onTalk(next => {
  const before = view
  view = next
  if (before.working && !next.working && !open && here) unread = true
  const other = JSON.stringify(next.question) !== JSON.stringify(before.question)
  // A question can come up on its own, while Zap is small.
  if (other && next.question && here && !open) unfold()
  render()
  if (!open || !other) return
  if (next.question) focusAnswer()
  // Setting up may have been waiting behind the question.
  else if (choosing) find('choose-codex').focus()
  else message.focus()
})
talk.onTyping(words => {
  view.answer = words
  if (open) render()
})
bridge.onHere(next => {
  here = next
  if (!here) fold()
  else if (view.question) unfold()
})
find('ask-always').addEventListener('click', () => talk.decide('always'))
find('ask-yes').addEventListener('click', () => talk.decide('once'))
find('ask-no').addEventListener('click', () => talk.decide('no'))
find('choose-codex').addEventListener('click', () => pick('codex'))
find('choose-claude').addEventListener('click', () => pick('claude'))
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing) return
  // The first press ends the work, and the next one folds the bubble.
  if (open && view.working && !result) talk.act('stop')
  else fold()
})

// A press that moves carries Zap around. A press that stays put opens or shrinks it.
let press: { x: number; y: number; moved: boolean } | undefined
let dragged = false
friend.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  friend.setPointerCapture(event.pointerId)
  press = { x: event.screenX, y: event.screenY, moved: false }
  dragged = false
  bridge.drag('start')
})
friend.addEventListener('pointermove', event => {
  if (!press) return
  press.moved ||= Math.hypot(event.screenX - press.x, event.screenY - press.y) > 4
  if (press.moved) bridge.drag('move')
})
const release = () => {
  if (press?.moved) {
    dragged = true
    bridge.drag('end')
  }
  press = undefined
}
friend.addEventListener('pointerup', release)
friend.addEventListener('pointercancel', release)
friend.addEventListener('contextmenu', event => {
  event.preventDefault()
  bridge.openMenu()
})
friend.addEventListener('click', () => {
  if (dragged) { dragged = false; return }
  if (open || noticing) fold()
  else if (news && !unread) bridge.openNews()
  else unfold()
})

let solid = false
document.addEventListener('mousemove', event => {
  const next = !!press || !!document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-solid]')
  if (next !== solid) bridge.setSolid((solid = next))
})

bridge.onResult(next => {
  result = next
  if (open) render()
  else unfold()
})
bridge.onOpen(unfold)
bridge.onSettings(next => {
  const switched = settings.brain !== next.brain
  settings = next
  if (switched) talk.act('stop')
  if (settings.brain) choosing = false
  render()
})
render()
