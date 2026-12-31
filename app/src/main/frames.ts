import { ipcMain, type WebContents, type WebFrameMain } from 'electron'
import { randomUUID } from 'node:crypto'
import type { Rect } from '../core/page'
import type { PageMethods } from '../preload/page'

type Waiting = { frame: WebFrameMain; resolve(value: unknown): void; reject(error: Error): void }
const waiting = new Map<number, Waiting>()
let nextId = 0

ipcMain.on('page-done', (event, id: number, result: unknown, error?: string) => {
  const call = waiting.get(id)
  // Only the frame that was asked may answer.
  if (!call || event.senderFrame !== call.frame) return
  waiting.delete(id)
  if (error) call.reject(new Error(error))
  else call.resolve(result)
})

type Result<Name extends keyof PageMethods> = Awaited<ReturnType<PageMethods[Name]>>

/** Asks Zap's script in one frame of a page. */
export function ask<Name extends keyof PageMethods>(frame: WebFrameMain, method: Name, args: Parameters<PageMethods[Name]>, limit = 5000): Promise<Result<Name>> {
  return new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => {
      waiting.delete(id)
      reject(new Error('The page is not responding.'))
    }, limit)
    waiting.set(id, {
      frame,
      resolve: value => { clearTimeout(timer); resolve(value as Result<Name>) },
      reject: error => { clearTimeout(timer); reject(error) },
    })
    try {
      frame.send('page', id, method, args)
    } catch {
      clearTimeout(timer)
      waiting.delete(id)
      reject(new Error('gone'))
    }
  })
}

const tokens = new WeakMap<WebFrameMain, string>()

async function announced(frame: WebFrameMain) {
  let token = tokens.get(frame)
  if (!token) {
    token = randomUUID()
    await ask(frame, 'announce', [token], 1000)
    await new Promise(resolve => setTimeout(resolve, 30))
    tokens.set(frame, token)
  }
  return token
}

/** Where a frame sits in the whole page, or nothing if it is hidden. */
export async function placeOf(frame: WebFrameMain, reveal = false): Promise<{ x: number; y: number; width: number; height: number } | undefined> {
  const { parent } = frame
  if (!parent) return { x: 0, y: 0, width: Infinity, height: Infinity }
  const token = await announced(frame)
  const outer = await placeOf(parent, reveal)
  const box = outer && (await ask(parent, 'frameBox', [token, reveal], 1500))
  return box && { ...box, x: box.x + outer.x, y: box.y + outer.y }
}

const silent = new WeakMap<WebFrameMain, { url: string; until: number }>()
/** The size of a frame if it answers. Some never do, and waiting for those again and again would take all day. */
export async function awake(frame: WebFrameMain) {
  const { url } = frame, before = silent.get(frame)
  if (before && before.url === url && Date.now() < before.until) return
  const size = await ask(frame, 'size', [], /^about:/.test(url) ? 250 : 1200).catch(() => undefined)
  if (size) silent.delete(frame)
  else silent.set(frame, { url, until: Date.now() + 5000 })
  return size
}

/** Where a frame shows up in a picture. Nothing when it cannot be seen, and `false` when it could be anywhere. */
async function spotOf(frame: WebFrameMain): Promise<Rect[] | undefined | false> {
  const { parent } = frame
  if (!parent) return false
  try {
    // Counters and other invisible frames are too small to show anything.
    const size = await awake(frame)
    if (size && (size.width < 3 || size.height < 3)) return
    // What is around it decides too: it can be hidden, or impossible to find.
    const around = parent.parent ? await spotOf(parent) : undefined
    if (parent.parent && !around) return around
    if (await awake(parent)) {
      const outer = await placeOf(parent).catch(() => undefined)
      const shift = (spot: Rect) => ({ ...spot, x: spot.x + outer!.x, y: spot.y + outer!.y })
      const own = outer && size ? await announced(frame).then(token => ask(parent, 'frameSpot', [token], 1500)).catch(() => undefined) : undefined
      if (own === null) return
      if (own) return [shift(own)]
      // It does not answer, but the page around it may still know it by its address.
      const alike = outer ? await ask(parent, 'framesAt', [frame.url], 1500).catch(() => []) : []
      if (alike.length) return alike.map(shift)
    }
    // The whole frame around it is safe to cover instead.
    return around || false
  } catch { return frame.isDestroyed() ? undefined : false }
}

/** Every place that has to be covered in a picture. `false` when one of them could be anywhere. */
export async function spotsOf(hidden: WebFrameMain[]): Promise<Rect[] | false> {
  const spots = await Promise.all(hidden.map(spotOf))
  return spots.includes(false) ? false : spots.flatMap(spot => spot || [])
}

const alike = (a: Rect[], b: Rect[]) => a.length === b.length && a.every((spot, index) => {
  const other = b[index]!
  return (['x', 'y', 'width', 'height'] as const).every(side => Math.abs(spot[side] - other[side]) < 1)
})

/**
 * Takes a picture together with the places to cover in it. The hidden parts have to stay still around that moment,
 * or a cover could end up beside what it hides. Nothing when they keep moving or one of them could be anywhere.
 */
export async function shotWithCovers<Image>(hidden: () => WebFrameMain[], take: () => Promise<Image | undefined>): Promise<{ image: Image; covers: Rect[] } | undefined> {
  for (let turn = 0; turn < 4; turn++) {
    const first = await spotsOf(hidden())
    if (!first) return
    if (first.length) {
      // A picture can show the page as it was a moment ago.
      await new Promise(resolve => setTimeout(resolve, 80))
      const still = await spotsOf(hidden())
      if (!still || !alike(first, still)) continue
    }
    const image = await take()
    if (!image) return
    const last = await spotsOf(hidden())
    if (last && alike(first, last)) return { image, covers: last }
  }
}

export const allFramesOf = (page: WebContents) => page.mainFrame.framesInSubtree.filter(frame => !frame.isDestroyed() && !frame.detached)

export const framesOf = (page: WebContents) =>
  page.mainFrame.framesInSubtree.filter(frame => !frame.isDestroyed() && !frame.detached).slice(0, 25)
