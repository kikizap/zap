import { app, ipcMain, WebContentsView, type BrowserWindow, type WebContents, type WebFrameMain } from 'electron'
import { join } from 'node:path'
import type { Rect } from '../core/page'
import { fitArea, type PickState, type Selection } from '../core/pick'
import { ask, framesOf, placeOf, shotWithCovers } from './frames'

/** Lets the user mark a part of a page. The layer lies over the page, which cannot see or touch it. */
export class Picker {
  private open?: { win: BrowserWindow; layer: WebContentsView; page: WebContents; state: PickState }

  constructor(private hiddenFrames: (page: WebContents) => { all: Set<WebFrameMain>; tops: WebFrameMain[] }, private picked: (question: string, selection: Selection) => void, private changed: () => void) {
    const mine = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !!this.open && event.sender === this.open.layer.webContents
    ipcMain.handle('pick', event => (mine(event) ? this.open!.state : undefined))
    ipcMain.on('pick-cancel', event => { if (mine(event)) this.stop() })
    ipcMain.on('pick-ask', (event, area: unknown, question: unknown) => {
      if (mine(event) && !this.open!.state.refused) void this.finish(area, String(question).slice(0, 2000))
    })
  }

  get active() { return !!this.open }

  start(win: BrowserWindow, page: WebContents, state: PickState, bounds: Electron.Rectangle) {
    this.stop()
    const layer = new WebContentsView({ webPreferences: { preload: join(import.meta.dirname, '../preload/pick.cjs'), sandbox: true, contextIsolation: true, transparent: true } })
    layer.setBackgroundColor('#00000000')
    layer.setBounds(bounds)
    layer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    layer.webContents.on('will-navigate', event => event.preventDefault())
    this.open = { win, layer, page, state }
    win.contentView.addChildView(layer)
    if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) void layer.webContents.loadURL(`${process.env.ELECTRON_RENDERER_URL}/pick.html`)
    else void layer.webContents.loadFile(join(import.meta.dirname, '../renderer/pick.html'))
    layer.webContents.focus()
    this.changed()
  }

  stop() {
    const { open } = this
    if (!open) return
    this.open = undefined
    if (!open.win.isDestroyed()) open.win.contentView.removeChildView(open.layer)
    if (!open.layer.webContents.isDestroyed()) open.layer.webContents.close()
    if (!open.page.isDestroyed()) open.page.focus()
    this.changed()
  }

  private async finish(area: unknown, question: string) {
    const { page, layer, win } = this.open!
    const { width, height } = layer.getBounds(), rect = fitArea(area, width, height)
    if (!rect || !question.trim()) return
    const url = page.getURL(), title = page.getTitle()
    const shot = await shotWithCovers(() => this.hiddenFrames(page).tops, () => page.capturePage(rect).catch(() => undefined)), image = shot?.image
    const text = await wordsIn(page, rect, frame => this.hiddenFrames(page).all.has(frame))
    const touches = (spot: Rect) => spot.x < rect.x + rect.width && spot.y < rect.y + rect.height && spot.x + spot.width > rect.x && spot.y + spot.height > rect.y
    const covers = shot?.covers.filter(touches).map(spot => ({ ...spot, x: spot.x - rect.x, y: spot.y - rect.y }))
    const small = covers && image && !image.isEmpty() ? (image.getSize().width > 1400 ? image.resize({ width: 1400 }) : image) : undefined
    const picture = small && covers && (covers.length
      ? await win.webContents.executeJavaScript(`drawMarks(${[small.toDataURL(), rect.width, rect.height, [], covers].map(value => JSON.stringify(value)).join(',')})`).catch(() => undefined) as string | undefined
      : `data:image/jpeg;base64,${small.toJPEG(85).toString('base64')}`)
    // It must be the page the user was looking at.
    const same = !page.isDestroyed() && page.getURL() === url && this.open?.page === page
    this.stop()
    if (!same) return
    this.picked(question, { url, title, text, picture, covered: covers ? covers.length > 0 : this.hiddenFrames(page).tops.length > 0 })
  }
}

/** The words inside an area, from every frame it touches. */
async function wordsIn(page: WebContents, area: Rect, hidden: (frame: WebFrameMain) => boolean): Promise<string> {
  const parts = await Promise.all(framesOf(page).map(async frame => {
    try {
      if (hidden(frame)) return ''
      const place = await placeOf(frame)
      if (!place) return ''
      const words = await ask(frame, 'wordsIn', [{ ...area, x: area.x - place.x, y: area.y - place.y }], 2500)
      return hidden(frame) ? '' : words
    } catch { return '' }
  }))
  return parts.filter(Boolean).join('\n').slice(0, 4000)
}
