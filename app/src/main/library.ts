import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { text, type Language } from '../core/catalog'
import { fresh, matching, spans, withVisit, without, type Bookmark, type LibraryAction, type LibraryState, type Visit } from '../core/library'
import type { Vault } from './signIns'
import { Store } from './store'

export interface LibraryHost {
  language(): Language
  open(url: string): void
  /** Bookmarks changed, which the toolbar shows. */
  changed(): void
  unseen: boolean
}

/** Pages the user and Zap opened, and the ones the user wants to keep. Encrypted, and only on this computer. */
export class Library {
  private win?: BrowserWindow
  private visits: Store<Visit>
  private bookmarks: Store<Bookmark>

  constructor(folder: string, vault: Vault, private host: LibraryHost) {
    this.visits = new Store<Visit>(join(folder, 'history'), vault, visit => fresh(visit), 5000)
    this.bookmarks = new Store<Bookmark>(join(folder, 'bookmarks'), vault, mark => typeof mark.url === 'string' && typeof mark.title === 'string', 2000)
    const mine = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !!this.win && event.sender === this.win.webContents
    ipcMain.handle('library', event => (mine(event) ? this.state() : undefined))
    ipcMain.on('library-act', (event, action: LibraryAction) => { if (mine(event)) this.act(action) })
  }

  visited(visit: Visit) { this.setVisits(withVisit(this.visits.list, visit)) }

  /** Titles often arrive after the page. */
  titled(url: string, title: string) {
    const [last] = this.visits.list
    if (last?.url === url && last.title !== title) this.setVisits([{ ...last, title }, ...this.visits.list.slice(1)])
  }

  has(url: string) { return this.bookmarks.list.some(mark => mark.url === url) }

  toggle(url: string, title: string) {
    if (this.has(url)) this.bookmarks.set(this.bookmarks.list.filter(mark => mark.url !== url))
    else this.bookmarks.add({ url, title: title || url, at: Date.now() })
    this.refresh()
    this.host.changed()
  }

  /** For the AI, after the user agreed. */
  find(query: string, days: number) {
    const since = Date.now() - days * 24 * 60 * 60_000
    return { visits: matching(this.visits.list, query, true).filter(visit => visit.at > since), bookmarks: matching(this.bookmarks.list, query, true) }
  }

  /** Bookmarks stay: the user made those on purpose. */
  clearHistory() {
    this.visits.clear()
    this.refresh()
  }

  save() {
    this.visits.save()
    this.bookmarks.save()
  }

  refresh() {
    if (!this.win) return
    this.win.setTitle(text('library', this.host.language()))
    this.win.webContents.send('library-state', this.state())
  }

  private state(): LibraryState { return { language: this.host.language(), visits: this.visits.list, bookmarks: this.bookmarks.list } }

  private setVisits(visits: Visit[]) {
    this.visits.set(visits)
    this.refresh()
  }

  private act(action: LibraryAction) {
    switch (action.do) {
      case 'open': return this.host.open(String(action.url))
      case 'forget': return this.setVisits(this.visits.list.filter(visit => visit.at !== action.at || visit.url !== action.url))
      case 'unmark': return this.has(action.url) ? this.toggle(action.url, '') : undefined
      case 'clear':
        if (action.span === 'all') this.clearHistory()
        else if (spans.includes(action.span)) this.setVisits(without(this.visits.list, action.span))
    }
  }

  open() {
    if (this.win) return this.host.unseen ? undefined : this.win.show()
    const win = (this.win = new BrowserWindow({
      width: 720, height: 640, minWidth: 460, minHeight: 320, show: false, title: text('library', this.host.language()), autoHideMenuBar: true,
      webPreferences: { preload: join(import.meta.dirname, '../preload/library.cjs'), sandbox: true, contextIsolation: true },
    }))
    win.on('page-title-updated', event => event.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.on('closed', () => { this.win = undefined })
    win.once('ready-to-show', () => { if (!this.host.unseen) win.show() })
    if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/library.html`)
    else void win.loadFile(join(import.meta.dirname, '../renderer/library.html'))
  }
}
