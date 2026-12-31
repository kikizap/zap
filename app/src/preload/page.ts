import { ipcRenderer } from 'electron'
import { answerFields, checkFrame, type Maker } from '../core/human'
import type { LocalElement, LocalView, Rect } from '../core/page'

// Runs in every frame of Zap's browser, in an isolated world that pages cannot see or change.
// It only answers questions from Zap. Clicks and typing are sent by the main process as real input.

type Control = HTMLElement & Partial<HTMLInputElement>
let found: HTMLElement[] = []
let changedAt = Date.now()

const clean = (text?: string | null) => (text ?? '').replace(/\s+/g, ' ').trim()
const rect = (box: DOMRect): Rect => ({ x: box.x, y: box.y, width: box.width, height: box.height })

function visible(el: Element) {
  const box = el.getBoundingClientRect()
  return box.width > 1 && box.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
}

/** Every element, including those inside open shadow roots. */
function* all(root: ParentNode): Generator<HTMLElement> {
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    yield el
    if (el.shadowRoot) yield* all(el.shadowRoot)
  }
}

const controls = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=option],' +
  '[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=gridcell],[contenteditable=""],[contenteditable=true]'

/** Many sites use plain elements as buttons, and the hand pointer gives them away. */
function pointer(el: HTMLElement) {
  if (getComputedStyle(el).cursor !== 'pointer') return false
  const parent = el.parentElement
  return !parent || getComputedStyle(parent).cursor !== 'pointer'
}

const searchy = (node: Control) => node.type === 'search' || /^search(box)?$/.test(node.getAttribute('role') ?? '') ||
  /^(q|query|search|keyword|kw|wd|search_query)$/i.test(node.name ?? '') ||
  /search|검색/i.test((node.getAttribute('aria-label') ?? '') + (node.placeholder ?? '') + (node.title ?? ''))

function describe(target: HTMLElement): LocalElement {
  const el = target as Control
  const tag = el.tagName.toLowerCase(), role = el.getAttribute('role') ?? ''
  const type = /^(input|button)$/.test(tag) ? (el.type ?? '').toLowerCase() : ''
  const root = el.getRootNode() as Document | ShadowRoot
  const labelled = (el.getAttribute('aria-labelledby') ?? '').split(' ').map(id => id && root.getElementById(id)?.innerText).join(' ')
  const pressable = tag === 'input' && /^(submit|button|image|reset)$/.test(type)
  const writes = !pressable && (tag === 'textarea' || el.isContentEditable || (tag === 'input' && !/^(checkbox|radio|file|range|color)$/.test(type)))
  const labels = [...(el.labels ?? [])].map(label => label.innerText).join(' ')
  const picture = el.querySelector('img[alt],[aria-label],svg title')
  const name = [
    clean(labelled), clean(el.getAttribute('aria-label')), clean(labels), pressable ? clean(el.value) : '',
    writes || tag === 'select' ? '' : clean(el.innerText), clean(el.placeholder), clean(el.title), clean(el.alt),
    clean(picture?.getAttribute('alt') ?? picture?.getAttribute('aria-label') ?? picture?.textContent), clean(el.name),
  ].find(Boolean) ?? ''
  const kind = type === 'file' ? 'file' : tag === 'a' && (el as unknown as HTMLAnchorElement).href ? 'link'
    : tag === 'select' ? 'select' : /^(checkbox|radio)$/.test(type || role) || role === 'switch' ? 'choice'
    : writes ? 'field' : el.matches(controls) ? 'button' : 'spot'
  const form = el.form ?? el.closest('form')
  const inputs = form ? ([...form.elements] as Control[]) : []
  const texts = inputs.filter(input => /^(text|search)$/.test(input.type ?? ''))
  const secret = inputs.some(input => input.type === 'password')
  const search = !secret && (writes ? searchy(el) || !!el.closest('[role=search]')
    : !!el.closest('[role=search]') || (texts.length === 1 && texts.some(searchy)))
  return {
    kind, name: name.slice(0, 100), type: type || undefined,
    href: kind === 'link' ? (el as unknown as HTMLAnchorElement).href.slice(0, 500) : undefined,
    autocomplete: el.getAttribute('autocomplete') ?? undefined,
    submits: (!!form && /^(submit|image)$/.test(type)) || undefined, search: search || undefined,
    value: tag === 'select' ? clean((target as unknown as HTMLSelectElement).selectedOptions[0]?.text).slice(0, 60)
      : writes && type !== 'password' ? clean(el.value ?? el.innerText).slice(0, 80) || undefined : undefined,
    options: tag === 'select' ? [...(target as unknown as HTMLSelectElement).options].slice(0, 40).map(option => clean(option.text).slice(0, 60)) : undefined,
    on: /^(checkbox|radio)$/.test(type) ? el.checked : /^(true|false)$/.test(el.getAttribute('aria-checked') ?? '') ? el.getAttribute('aria-checked') === 'true' : undefined,
    disabled: el.disabled || el.getAttribute('aria-disabled') === 'true' || undefined,
  }
}

const at = (index: number) => {
  const el = found[index]
  if (!el?.isConnected || !visible(el)) throw new Error('gone')
  return el
}

/** The deepest element at a point, looking through open shadow roots. */
function hit(x: number, y: number) {
  let el = document.elementFromPoint(x, y)
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y)
    if (!inner || inner === el) break
    el = inner
  }
  return el as HTMLElement | null
}

const within = (outer: Node, inner: Node | null): boolean => {
  for (let node = inner; node; node = node.parentNode ?? (node as ShadowRoot).host ?? null) if (node === outer) return true
  return false
}

/** A point where a click would reach the element, if any part of it is uncovered. */
function reachable(el: HTMLElement) {
  for (const box of el.getClientRects()) {
    for (const [across, down] of [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]] as const) {
      const x = box.x + box.width * across, y = box.y + box.height * down
      const top = hit(x, y)
      if (top && within(el, top)) return { x, y }
    }
  }
}

const answers = Object.values(answerFields).map(name => `[name="${name}"]`).join(',')
/** Whether this is, or closely surrounds, the box of a "are you human?" check. Some keep their frame out of reach. */
function isCheck(target: HTMLElement) {
  if (target.closest('.cf-turnstile,.g-recaptcha,.h-captcha')) return true
  let el: HTMLElement | null = target
  for (let step = 0; el && el !== document.body && step < 4 && el.getBoundingClientRect().height < 200; step++, el = el.parentElement) {
    if (el.querySelector(answers)) return true
  }
  return false
}

/** The frame itself may not answer, so what it is gets decided out here too. */
const frameAsTarget = (el: HTMLElement) =>
  ({ kind: 'frame' as const, name: '', human: !!checkFrame((el as HTMLIFrameElement).src) || isCheck(el) || undefined })

const frames = new Map<string, HTMLElement>()

const methods = {
  read(from: number): LocalView {
    const nodes = document.body ? [...all(document.body)].slice(0, 20_000) : []
    const named = new Set(nodes.filter(el => el.matches(controls) && visible(el)))
    const extra = nodes.filter(el => !named.has(el) && visible(el) && pointer(el) && ![...named].some(other => within(other, el) || within(el, other)))
    for (const el of extra) named.add(el)
    const onScreen = (el: HTMLElement) => {
      const box = el.getBoundingClientRect()
      return box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth
    }
    const inOrder = nodes.filter(el => named.has(el))
    // What is on screen matters most. The rest helps Zap decide where to scroll.
    found = [...inOrder.filter(onScreen).slice(0, 140), ...inOrder.filter(el => !onScreen(el)).slice(0, 60)]
    const text = (document.body?.innerText ?? '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
    const scroller = document.scrollingElement
    return {
      title: clean(document.title).slice(0, 200), text: text.slice(from, from + 6000), left: Math.max(0, text.length - from - 6000),
      width: innerWidth, height: innerHeight, above: Math.round(scrollY),
      below: Math.max(0, Math.round((scroller?.scrollHeight ?? 0) - innerHeight - scrollY)),
      elements: found.map(el => ({ ...describe(el), box: rect(el.getBoundingClientRect()), shown: onScreen(el) && !!reachable(el) })),
    }
  },
  /** The words that can be seen inside an area of this frame. */
  wordsIn(area: Rect) {
    const lines: string[] = []
    let last: Element | null = null, size = 0
    const roots: ParentNode[] = [document.body, ...[...all(document.body)].flatMap(el => (el.shadowRoot ? [el.shadowRoot] : []))]
    for (const root of roots) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walk.nextNode(); node && size < 4000; node = walk.nextNode()) {
        const parent = node.parentElement, words = clean(node.textContent)
        if (!words || !parent || /^(script|style|noscript|template)$/i.test(parent.tagName)) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const inside = [...range.getClientRects()].some(box => {
          const across = Math.min(box.right, area.x + area.width) - Math.max(box.x, area.x), down = Math.min(box.bottom, area.y + area.height) - Math.max(box.y, area.y)
          return across > 2 && down > box.height / 2
        })
        if (!inside || !visible(parent)) continue
        const block = parent.closest('p,li,td,th,h1,h2,h3,h4,h5,h6,div,section,article,a,button')
        if (block && block === last) lines[lines.length - 1] += ` ${words}`
        else lines.push(words)
        last = block
        size += words.length
      }
    }
    return lines.join('\n').slice(0, 4000)
  },
  describe: (index: number) => describe(at(index)),
  /** Brings an element into view and finds a point on it that is not covered. */
  async aim(index: number) {
    const el = at(index)
    const now = reachable(el)
    if (now) return now
    // Off screen, or scrolled out of a list inside the page.
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    await new Promise(resolve => setTimeout(resolve, 150))
    const spot = reachable(el)
    if (!spot) throw new Error('covered')
    return spot
  },
  /** What a click at this point would reach. */
  describeAt(x: number, y: number) {
    let el = hit(x, y)
    if (!el) return
    if (/^i?frame$/i.test(el.tagName)) return frameAsTarget(el)
    if (isCheck(el)) return { kind: 'spot' as const, name: '', human: true }
    const control = el.closest<HTMLElement>(controls)
    if (!control) while (el.parentElement && getComputedStyle(el).cursor === 'pointer' && getComputedStyle(el.parentElement).cursor === 'pointer') el = el.parentElement
    return describe(control ?? el)
  },
  /** What a key press would reach. */
  describeFocus() {
    let el = document.activeElement as HTMLElement | null
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement
    if (!el || el === document.body) return
    return /^i?frame$/i.test(el.tagName) ? frameAsTarget(el) : describe(el)
  },
  selectAll(index: number) {
    const el = at(index) as Control
    const focused = () => (el.getRootNode() as Document | ShadowRoot).activeElement === el
    if (!focused()) el.focus()
    if (el.select) el.select()
    else getSelection()?.selectAllChildren(el)
    return focused()
  },
  choose(index: number, option: string) {
    const el = at(index) as unknown as HTMLSelectElement
    const wanted = clean(option).toLowerCase()
    const texts = [...el.options].map(o => clean(o.text).toLowerCase())
    const position = texts.indexOf(wanted) >= 0 ? texts.indexOf(wanted) : texts.findIndex(text => text.includes(wanted))
    if (position < 0) return false
    el.focus()
    el.selectedIndex = position
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  },
  /** Whether the user has passed a check in this frame. */
  passed: (maker: Maker) => [...all(document)].some(el => el.getAttribute('name') === answerFields[maker] && !!(el as unknown as HTMLInputElement).value),
  /** Where a frame that has announced itself is: a place, `null` when it cannot be seen, or nothing when it is unknown. */
  frameSpot(token: string): Rect | null | undefined {
    const el = frames.get(token)
    if (!el?.isConnected) return
    return visible(el) ? rect(el.getBoundingClientRect()) : null
  },
  /** The frames that can be seen in this one, by the address they were given. */
  seenFrames: () => [...all(document)].flatMap(el => {
    if (!/^i?frame$/i.test(el.tagName) || !visible(el)) return []
    const box = el.getBoundingClientRect()
    // Closed puzzles wait far outside the page.
    return box.bottom + scrollY > 0 && box.right + scrollX > 0 ? [{ url: (el as HTMLIFrameElement).src, width: box.width, height: box.height }] : []
  }),
  framesAt: (url: string) => [...all(document)].flatMap(el =>
    /^i?frame$/i.test(el.tagName) && ((el as HTMLIFrameElement).src || 'about:blank') === url && visible(el) ? [rect(el.getBoundingClientRect())] : []),
  size: () => ({ width: innerWidth, height: innerHeight }),
  quietFor: () => (document.readyState === 'loading' ? 0 : Date.now() - changedAt),
  /** Tells the parent frame which of its frames this is, without the page taking part. */
  announce(token: string) { parent.postMessage({ zapFrame: token }, '*') },
  async frameBox(token: string, reveal: boolean) {
    const el = frames.get(token)
    if (!el?.isConnected) return
    if (reveal) {
      const box = el.getBoundingClientRect()
      if (box.top < 0 || box.top > innerHeight - 40) {
        el.scrollIntoView({ block: 'center', behavior: 'instant' })
        await new Promise(resolve => setTimeout(resolve, 120))
      }
    }
    const box = el.getBoundingClientRect(), style = getComputedStyle(el)
    if (!visible(el)) return
    return {
      x: box.x + el.clientLeft + parseFloat(style.paddingLeft), y: box.y + el.clientTop + parseFloat(style.paddingTop),
      width: el.clientWidth, height: el.clientHeight,
    }
  },
}
export type PageMethods = typeof methods

addEventListener('message', event => {
  const token = event.data?.zapFrame
  if (typeof token !== 'string') return
  event.stopImmediatePropagation()
  for (const el of all(document)) {
    if (/^i?frame$/i.test(el.tagName) && (el as HTMLIFrameElement).contentWindow === event.source) frames.set(token, el)
  }
}, true)

new MutationObserver(() => { changedAt = Date.now() }).observe(document, { childList: true, subtree: true })

ipcRenderer.on('page', async (_, id: number, method: keyof PageMethods, args: unknown[]) => {
  try {
    ipcRenderer.send('page-done', id, await (methods[method] as (...given: unknown[]) => unknown)(...args))
  } catch (error) {
    ipcRenderer.send('page-done', id, undefined, error instanceof Error ? error.message : 'failed')
  }
})
