import { text } from '../core/catalog'
import type { Rect } from '../core/page'
import { fitArea, type PickBridge } from '../core/pick'

declare global { interface Window { zapPick: PickBridge } }

const bridge = window.zapPick
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const area = find('area'), hint = find('hint'), form = find<HTMLFormElement>('form'), question = find<HTMLInputElement>('question')
const { language, refused } = await bridge.state()

document.documentElement.lang = language
find('words').textContent = text(refused ? 'pickRefused' : 'pickHint', language)
find('all').textContent = text('pickAll', language)
find('all').hidden = refused
find('cancel').textContent = text('pickCancel', language)
question.placeholder = text('pickQuestion', language)
question.setAttribute('aria-label', text('pickQuestion', language))
find('send').setAttribute('aria-label', text('send', language))

let marked: Rect | undefined
let from: { x: number; y: number } | undefined

function draw(rect: Rect) {
  area.hidden = false
  document.body.classList.add('marked')
  for (const side of ['left', 'top', 'width', 'height'] as const) area.style[side] = `${side === 'left' ? rect.x : side === 'top' ? rect.y : rect[side]}px`
}

function finish(rect: Rect | undefined) {
  marked = rect
  form.hidden = !rect
  hint.hidden = !!rect
  if (!rect) {
    area.hidden = true
    document.body.classList.remove('marked')
    return
  }
  draw(rect)
  // Below the part, or above it, or inside when it fills the page.
  const { offsetWidth: width, offsetHeight: height } = form
  const below = rect.y + rect.height + 12, above = rect.y - height - 12
  form.style.top = `${below + height + 8 < innerHeight ? below : above > 8 ? above : innerHeight - height - 16}px`
  form.style.left = `${Math.min(Math.max(12, rect.x), innerWidth - width - 12)}px`
  question.focus()
}

addEventListener('pointerdown', event => {
  if (refused || event.button !== 0 || (event.target as Element).closest('#hint,#form')) return
  finish(undefined)
  hint.hidden = true
  from = { x: event.clientX, y: event.clientY }
  document.body.setPointerCapture(event.pointerId)
})
const spanned = (event: PointerEvent): Rect => ({
  x: Math.min(from!.x, event.clientX), y: Math.min(from!.y, event.clientY), width: Math.abs(event.clientX - from!.x), height: Math.abs(event.clientY - from!.y),
})
addEventListener('pointermove', event => { if (from) draw(spanned(event)) })
addEventListener('pointerup', event => {
  if (!from) return
  const rect = fitArea(spanned(event), innerWidth, innerHeight)
  from = undefined
  finish(rect)
})
addEventListener('pointercancel', () => { from = undefined; finish(undefined) })
find('all').addEventListener('click', () => finish({ x: 0, y: 0, width: innerWidth, height: innerHeight }))
find('cancel').addEventListener('click', () => bridge.cancel())
addEventListener('keydown', event => { if (event.key === 'Escape' && !event.isComposing) bridge.cancel() })
form.addEventListener('submit', event => {
  event.preventDefault()
  if (marked && question.value.trim()) bridge.ask(marked, question.value.trim())
})
find(refused ? 'cancel' : 'all').focus({ focusVisible: false } as FocusOptions)
