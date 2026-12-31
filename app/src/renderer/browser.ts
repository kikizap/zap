import { text, type TextKey } from '../core/catalog'
import type { Rect, ToolbarBridge } from '../core/page'

declare global {
  interface Window {
    zapToolbar: ToolbarBridge
    drawMarks(picture: string, width: number, height: number, marks: { ref: number; box: Rect }[], covers: Rect[]): Promise<string>
  }
}

const toolbar = window.zapToolbar
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const address = find<HTMLInputElement>('address'), tabs = find('tabs')

function button(label: string, act: () => void, name = label) {
  const el = document.createElement('button')
  el.type = 'button'
  el.textContent = label
  el.setAttribute('aria-label', name)
  el.addEventListener('click', act)
  return el
}

const names: Record<string, TextKey> = { back: 'back', forward: 'forward', reload: 'reload', address: 'address', pick: 'pickPart', site: 'sitePermissions', downloads: 'downloads', library: 'library', mark: 'bookmark' }
toolbar.onState(state => {
  document.documentElement.lang = state.language
  for (const [id, key] of Object.entries(names)) {
    find(id).setAttribute('aria-label', text(key, state.language))
    if (id !== 'address') find(id).title = text(key, state.language)
  }
  tabs.replaceChildren(...state.tabs.map(tab => {
    const el = document.createElement('div')
    el.className = tab.current ? 'tab current' : 'tab'
    el.append(button(tab.title || '…', () => toolbar.act({ do: 'show', tab: tab.id })), button('×', () => toolbar.act({ do: 'close', tab: tab.id }), text('closeTab', state.language)))
    return el
  }), Object.assign(button('+', () => toolbar.act({ do: 'new' }), text('newTab', state.language)), { id: 'new' }))
  if (document.activeElement !== address) address.value = state.url
  find<HTMLButtonElement>('back').disabled = !state.back
  find<HTMLButtonElement>('forward').disabled = !state.forward
  find<HTMLButtonElement>('mark').disabled = find<HTMLButtonElement>('pick').disabled = !/^https?:/.test(state.url)
  find('mark').setAttribute('aria-pressed', String(state.marked))
  find('pick').setAttribute('aria-pressed', String(state.picking))
  document.body.classList.toggle('loading', state.loading)
})

for (const step of ['back', 'forward', 'reload', 'pick', 'mark', 'library'] as const) find(step).addEventListener('click', () => toolbar.act({ do: step }))
for (const name of ['site', 'downloads'] as const) find(name).addEventListener('click', () => toolbar.act({ do: 'menu', name }))
address.addEventListener('focus', () => address.select())
find('bar').addEventListener('submit', event => {
  event.preventDefault()
  address.blur()
  toolbar.act({ do: 'go', to: address.value })
})

/** Draws element numbers on a picture of the page. The page itself is left alone. */
window.drawMarks = async (picture, width, height, marks, covers) => {
  const image = new Image()
  image.src = picture
  await image.decode()
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const pen = canvas.getContext('2d')!
  pen.drawImage(image, 0, 0, width, height)
  // Parts that must not reach an AI. The user's own view stays as it is.
  pen.fillStyle = '#8a8c96'
  for (const { x, y, width, height } of covers) pen.fillRect(Math.floor(x) - 2, Math.floor(y) - 2, Math.ceil(width) + 5, Math.ceil(height) + 5)
  pen.font = 'bold 11px sans-serif'
  pen.textBaseline = 'top'
  for (const { ref, box } of marks) {
    pen.strokeStyle = '#304af5cc'
    pen.strokeRect(box.x + 0.5, box.y + 0.5, box.width - 1, box.height - 1)
    const label = String(ref), wide = pen.measureText(label).width + 5
    const x = Math.min(Math.max(box.x, 0), width - wide), y = Math.min(Math.max(box.y - 6, 0), height - 13)
    pen.fillStyle = '#304af5'
    pen.fillRect(x, y, wide, 13)
    pen.fillStyle = '#fff'
    pen.fillText(label, x + 2.5, y + 1)
  }
  return canvas.toDataURL('image/jpeg', 0.72)
}
