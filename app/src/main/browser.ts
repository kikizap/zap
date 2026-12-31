import { app, BrowserWindow, ipcMain, session, WebContentsView, type WebContents, type WebFrameMain } from 'electron'
import { join } from 'node:path'
import type { Question } from '../core/bridge'
import type { Language } from '../core/catalog'
import { hiddenInside, isPublicUrl, whyNoAgents, type PageElement } from '../core/guard'
import type { LocalElement, PageView, Rect, ToolbarAction, ToolbarState } from '../core/page'
import { checkFrame, type Check } from '../core/human'
import type { SharedFile } from '../core/folders'
import { aboutSelection, type Selection } from '../core/pick'
import { siteOf, type SiteThing } from '../core/sites'
import { BrowserSettings } from './browserSettings'
import { Downloads, type Saved } from './downloads'
import { allFramesOf, ask, awake, framesOf, placeOf, shotWithCovers, spotsOf } from './frames'
import { Library } from './library'
import { Picker } from './picker'
import { Store } from './store'
import { Uploads } from './uploads'
import { SharedFiles } from './sharedFiles'
import { SignIns, type Vault } from './signIns'

interface Tab {
  id: number
  view: WebContentsView
  /** Set for a mini-app's tab: where it may go. */
  allows?: (url: string) => boolean
  /** Set for a mini-app that may only read: it can neither save nor upload files. */
  readOnly?: boolean
  opener?: Tab
  /** An address that was typed or opened directly, until a page arrives. */
  going?: string
  /** Not signed in anywhere. */
  guest?: boolean
}

/** What the browser needs from the rest of Zap. */
export interface BrowserHost {
  /** Where Zap keeps its own files. */
  folder: string
  /** The computer's usual download folder. */
  downloads(): string
  vault: Vault
  language(): Language
  ask(question: Question, signal: AbortSignal): Promise<boolean>
  pickFiles(site: string, many: boolean): Promise<string[]>
  /** Lets the user pick a folder for Zap to use. */
  pickFolder(): Promise<string | undefined>
  /** The folder holds too much to share. */
  tooMuch(): void
  pickPlace(suggested: string): Promise<string | undefined>
  /** The user marked a part of a page and asks about it. */
  askAbout(question: string): void
  /** Something in the menus changed. */
  changed(): void
  /** Shows a menu of the toolbar in the browser window. */
  menu(name: 'site' | 'downloads', window: BrowserWindow): void
  /** A test copy keeps every window out of sight. */
  unseen: boolean
  /** Development only: a local page to practise on. */
  practiceHost?: string
}

const barHeight = 80
const pdfViewer = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const keys: Record<string, string> = {
  Enter: 'Return', Escape: 'Escape', Tab: 'Tab', Space: 'Space', Backspace: 'Backspace', Delete: 'Delete',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End',
}
export const keyNames = Object.keys(keys)
/** The same keys as Windows numbers them, which is how the browser itself knows them. */
const keyCodes: Record<string, number> = {
  Enter: 13, Escape: 27, Tab: 9, Space: 32, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, PageUp: 33, PageDown: 34, Home: 36, End: 35,
}

/** Zap's own browser window, separate from the browser the user normally uses. The user can take over at any time. */
export class Browser {
  private win?: BrowserWindow
  private tabs: Tab[] = []
  private current?: Tab
  /** The tab a mini-app works in, whatever the user looks at meanwhile. */
  private pinned?: Tab
  private nextTab = 0
  private refs: { frame: WebFrameMain; index: number }[] = []
  /** Requests under way in each page, and since when. */
  private busy = new Map<number, Map<number, number>>()

  private signIns: SignIns
  /** The app is quitting, so closing the window really closes it. */
  private leaving = false
  /** From now on closing the window really closes it. */
  leave() { this.leaving = true }
  /** On screen as far as the page can tell, but the user only sees the small preview. */
  private tucked = true
  private peekUntil = 0
  private peeking = false
  /** Gets small pictures of the page while Zap works, or nothing when the window itself is on screen. */
  onPeek: (picture?: string) => void = () => {}

  readonly settings: BrowserSettings
  readonly downloads: Downloads
  readonly library: Library
  readonly files: SharedFiles
  private reminded = false
  private uploads: Uploads
  /** Where the AI wants the next download to go. */
  private into?: { path: string; label: string }
  private picker: Picker
  /** What the user marked last, and the question that came with it until that is sent. */
  private marked?: Selection & { question?: string }
  private extraHost?: string
  /** When Zap last did something in the browser, and in which tab. */
  private acted = { at: 0, tab: undefined as Tab | undefined }

  constructor(private host: BrowserHost) {
    const { folder, vault } = host
    this.extraHost = host.practiceHost
    this.settings = new BrowserSettings(join(folder, 'browser.json'), () => host.changed())
    this.downloads = new Downloads(new Store<Saved>(join(folder, 'downloads'), vault, item => typeof item.name === 'string' && Number.isFinite(item.at), 200), {
      waiting: join(folder, 'downloads-waiting'), folder: () => this.settings.downloadFolder(host.downloads()),
      askWhere: () => this.settings.askWhere, ask: host.ask, pickPlace: host.pickPlace,
    })
    this.files = new SharedFiles(() => this.settings.folders)
    this.uploads = new Uploads({
      allowed: (folder, site) => this.settings.mayUpload(folder, site), again: id => this.files.find(id),
      mayShare: () => !this.acted.tab?.allows, folderWanted: () => this.settings.folderWanted(), shareFolder: () => this.shareFolder(),
      remind: () => {
        // A mini-app cannot use the folders.
        if (this.reminded || this.acted.tab?.allows) return []
        this.reminded = true
        return this.files.names
      },
      uploaded: (names, site) => {
        for (const name of names) this.downloads.kept.add({ name, site, at: Date.now(), size: 0, result: 'uploaded', byZap: true })
        host.changed()
      },
      ask: host.ask, pickFiles: host.pickFiles, rule: site => this.settings.rule(site, 'upload') })
    this.library = new Library(folder, vault, { language: host.language, open: url => void this.visit(url), changed: () => this.tell(), unseen: host.unseen })
    this.picker = new Picker(page => this.hiddenFrames(page), (question, selection) => {
      this.marked = { ...selection, question }
      host.askAbout(question)
    }, () => this.tell())
    app.on('before-quit', () => this.leave())
    this.signIns = new SignIns(join(folder, 'sign-ins'), vault, () => this.session().cookies)
    ipcMain.on('toolbar', (event, action: ToolbarAction) => {
      if (event.sender === this.win?.webContents) this.use(action)
    })
  }

  get address() { return this.tab?.view.webContents.getURL() ?? '' }

  /** The site the user is looking at. */
  get site() { return siteOf(this.current?.view.webContents.getURL() ?? '') }

  rule(site: string, thing: SiteThing) { return this.settings.rule(site, thing) }

  /** Lets the user pick a folder for Zap. Its name as the AI knows it. */
  async shareFolder(): Promise<string | undefined> {
    const path = await this.host.pickFolder()
    if (!path) return
    const real = this.settings.share(path)
    if (!real) return void this.host.tooMuch()
    // The AI has just been told.
    this.reminded = true
    return this.files.names[this.settings.folders.findIndex(own => own.path === real)]
  }

  /** A new request: the AI may need to hear about the shared folders again. */
  begin() { this.reminded = false }

  /** Files for the next file window, or a folder for the next download. Call without either once the step is over. */
  prepare(step: { files?: SharedFile[]; into?: { path: string; label: string } } = {}) {
    this.uploads.offer(step.files)
    this.into = step.into
  }

  /** What came of files the page wanted or offered after Zap's last step. Waits while the user decides. */
  async fileNews(signal: AbortSignal): Promise<string> {
    const upload = await this.uploads.news(signal)
    // The page reacts to its new file.
    if (upload && !signal.aborted) await this.settle()
    return [upload, await this.downloads.news(signal)].filter(Boolean).join('\n')
  }

  /** Opens a page for the user, in a tab of its own. */
  /** The user picked an address, for example a link in an answer. */
  async visit(url: string) {
    if (!isPublicUrl(url, this.extraHost)) return
    await this.signIns.restore()
    const tab = this.current && !this.current.view.webContents.getURL() ? this.current : this.addTab()
    tab.going = new URL(url).href
    void tab.view.webContents.loadURL(url).catch(() => {})
    await this.start()
  }

  /** Zap, and not the user, is the one using this tab. */
  private driven(tab: Tab) {
    const { at, tab: its } = this.acted
    return Date.now() - at < 10_000 && !!its && (tab === its || tab.opener === its)
  }

  /** The part of a page the user marked last. */
  get selection(): Selection | undefined { return this.marked }

  /** Adds what the user marked to the question that came with it, once. */
  withSelection(message: string): string {
    const { marked } = this
    if (!marked?.question) return message
    const { question } = marked
    marked.question = undefined
    return question === message ? aboutSelection(message, marked) : message
  }

  private pick() {
    if (this.picker.active) return this.picker.stop()
    const page = this.current?.view.webContents, site = this.site
    if (!this.win || !page || !site) return
    const refused = !!whyNoAgents(page.getURL()) || this.rule(site, 'view') === 'block'
    this.picker.start(this.win, page, { language: this.host.language(), refused }, this.current!.view.getBounds())
  }

  /** The language or something in the lists changed. */
  refresh() {
    this.host.changed()
    this.library.refresh()
    this.tell()
  }

  /** Call before every step of Zap's own. */
  private async act() {
    const { tab } = this
    if (!tab) return
    this.acted = { at: Date.now(), tab }
    const watching = await this.uploads.start(tab.view.webContents, !!tab.readOnly)
    if (!watching && (tab.readOnly || this.rule(siteOf(this.address), 'upload') === 'block')) throw new Error('Zap cannot act on this page right now.')
    this.acted.at = Date.now()
  }

  private get tab() { return this.pinned ? this.tabs.find(tab => tab === this.pinned) : this.current }

  async open(url: string) {
    await this.signIns.restore()
    if (this.pinned && !this.tab) throw new Error('The page was closed.')
    const tab = this.tab ?? this.addTab(), page = tab.view.webContents
    this.acted = { at: Date.now(), tab }
    tab.going = new URL(url).href
    // A redirect or a slow page also rejects, and reading the page afterwards shows what happened.
    await Promise.race([page.loadURL(url).catch(() => {}), sleep(15_000)])
    await this.settle()
  }

  async back() {
    const history = this.page().navigationHistory
    if (history.canGoBack()) history.goBack()
    await this.settle()
  }

  async read(from = 0, picture = true): Promise<PageView> {
    const page = this.page()
    this.refs = []
    const start = Math.max(0, Math.floor(from) || 0)
    const hidden = this.hiddenFrames(page)
    const main = await ask(page.mainFrame, 'read', [start], 8000)
    const view: PageView = {
      url: page.getURL(), title: main.title, text: main.text, left: main.left, above: main.above, below: main.below,
      width: main.width, height: main.height, elements: [], covered: false,
      tabs: this.tabs.map(tab => ({ id: tab.id, title: tab.view.webContents.getTitle().slice(0, 60), url: tab.view.webContents.getURL().slice(0, 200), current: tab === this.tab })),
    }
    const marks: { ref: number; box: Rect }[] = []
    const add = (frame: WebFrameMain, elements: (LocalElement & { box: Rect; shown: boolean })[], place: Rect) => {
      elements.forEach(({ box, ...element }, index) => {
        this.refs.push({ frame, index })
        const ref = this.refs.length
        // Cut to the part of the frame that is on screen.
        const x = Math.max(place.x + box.x, place.x, 0), y = Math.max(place.y + box.y, place.y, 0)
        const right = Math.min(place.x + box.x + box.width, place.x + place.width, main.width)
        const bottom = Math.min(place.y + box.y + box.height, place.y + place.height, main.height)
        const shown = element.shown && right - x > 2 && bottom - y > 2
        view.elements.push({ ...element, ref, shown })
        if (shown) marks.push({ ref, box: { x, y, width: right - x, height: bottom - y } })
      })
    }
    add(page.mainFrame, main.elements, { x: 0, y: 0, width: main.width, height: main.height })
    // What is inside a check is for the user alone.
    const parts = await Promise.all(framesOf(page).filter(frame => frame !== page.mainFrame && !checkFrame(frame.url) && !hidden.all.has(frame)).map(async frame => {
      try {
        if (!(await awake(frame))) return
        const place = await placeOf(frame)
        if (!place || place.width < 30 || place.height < 20) return
        return { frame, place, part: await ask(frame, 'read', [0], 2500) }
      } catch { /* A frame can disappear or stay busy without spoiling the rest. */ }
    }))
    for (const found of parts) {
      // It may have moved on to another site while it was being read.
      if (!found || this.hiddenFrames(page).all.has(found.frame)) continue
      add(found.frame, found.part.elements, found.place)
      if (found.part.text && !start) view.text += `\n--- embedded: ${hostOf(found.frame.url)} ---\n${found.part.text.slice(0, 4000)}`
    }
    // Told to the AI even without a picture, because words are missing too.
    const spots = hidden.tops.length ? await spotsOf(hidden.tops) : []
    view.covered = !spots || spots.length > 0
    if (picture) view.picture = await this.picture(main.width, main.height, marks)
    return view
  }

  /** Finds an "are you human?" check that can be seen, and whether the user has passed it. */
  async check(): Promise<Check | 'passed' | undefined> {
    const found = (await Promise.all(framesOf(this.page()).map(async (frame): Promise<(Check | 'passed')[]> => {
      try {
        const own = checkFrame(frame.url)
        if (own) {
          // Cloudflare's frame is out of reach for the page around it, but it knows its own size.
          const size = own.maker === 'turnstile' && frame.parent ? await awake(frame) : undefined
          return size && size.width >= 100 && size.height >= 40 ? [(await ask(frame.parent!, 'passed', ['turnstile'], 1500)) ? 'passed' : 'form'] : []
        }
        if (frame.parent && !(await awake(frame))) return []
        const seen = (await ask(frame, 'seenFrames', [], 1500)).filter(({ width, height }) => width >= 100 && height >= 40)
        return await Promise.all(seen.flatMap(({ url }) => {
          const its = checkFrame(url)
          if (!its || its.maker === 'turnstile') return []
          return [(its.maker ? ask(frame, 'passed', [its.maker], 1500) : Promise.resolve(false)).then(passed => (passed ? 'passed' : its.kind === 'task' ? 'now' : 'form'))]
        }))
      } catch { return [] /* Gone already. */ }
    }))).flat()
    return found.find(kind => kind === 'now') ?? found.find(kind => kind === 'form') ?? found[0]
  }

  /** Embedded parts from sites that must not reach an AI, with everything inside them. `tops` are the outermost ones. */
  private hiddenFrames(page: WebContents) {
    const all = new Set<WebFrameMain>(), tops: WebFrameMain[] = [], address = page.getURL()
    // Parents come before the frames inside them.
    for (const frame of allFramesOf(page)) {
      if (!frame.parent) continue
      if (all.has(frame.parent)) all.add(frame)
      else if (hiddenInside([frame.url, frame.origin], address, site => this.rule(site, 'view'))) {
        all.add(frame)
        tops.push(frame)
      }
    }
    return { all, tops }
  }

  /** Whether the page itself is still on its way, so that what is missing may only be late. */
  get arriving() { return !!this.tab?.view.webContents.isLoadingMainFrame() }

  /** Before the user takes over: nothing of Zap's stays attached to the page. */
  release() { this.uploads.release() }

  async describe(ref: number): Promise<PageElement | undefined> {
    const target = this.refs[ref - 1]
    if (!target) return
    if (this.hiddenFrames(this.page()).all.has(target.frame)) return { ref, kind: 'spot', name: '', hidden: true }
    try { return { ...(await ask(target.frame, 'describe', [target.index])), ref } } catch { return undefined }
  }

  /** What a click at a point on the picture would reach, even inside an embedded frame. */
  async describeAt(x: number, y: number): Promise<PageElement | undefined> {
    const spots = await spotsOf(this.hiddenFrames(this.page()).tops)
    if (spots && spots.some(spot => x >= spot.x && y >= spot.y && x <= spot.x + spot.width && y <= spot.y + spot.height)) return { ref: 0, kind: 'spot', name: '', hidden: true }
    const { frame, place } = await this.frameAt(x, y)
    if (checkFrame(frame.url)) return { ref: 0, kind: 'spot', name: '', human: true }
    const element = await ask(frame, 'describeAt', [x - place.x, y - place.y])
    // Something hidden could be anywhere, and this is a frame that cannot be told apart from it.
    if (!spots && element && (element.kind === 'frame' || element.kind === 'spot')) return { ref: 0, kind: 'spot', name: '', hidden: true }
    return element && { ...element, kind: element.kind === 'frame' ? 'spot' : element.kind, ref: 0 }
  }

  async describeFocus(): Promise<PageElement | undefined> {
    const frame = this.page().focusedFrame ?? this.page().mainFrame
    if (checkFrame(frame.url)) return { ref: 0, kind: 'spot', name: '', human: true }
    if (this.hiddenFrames(this.page()).all.has(frame)) return { ref: 0, kind: 'spot', name: '', hidden: true }
    const element = await ask(frame, 'describeFocus', [])
    return element && { ...element, kind: element.kind === 'frame' ? 'spot' : element.kind, ref: 0 }
  }

  /** Part of the page itself, and not of something embedded in it. */
  inMainFrame(ref: number) { return this.refs[ref - 1]?.frame.parent === null }

  async click(ref: number) {
    const spot = await this.aim(ref), target = this.refs[ref - 1]
    if (!spot || !target) return false
    await this.act()
    await this.press(spot.x, spot.y, target.frame)
    await this.settle()
    return true
  }

  async clickAt(x: number, y: number) {
    await this.act()
    await this.press(x, y, (await this.frameAt(x, y)).frame)
    await this.settle()
  }

  async type(ref: number, text: string, enter: boolean) {
    const spot = await this.aim(ref)
    const target = this.refs[ref - 1]
    if (!spot || !target) return false
    await this.act()
    this.page().focus()
    await this.press(spot.x, spot.y, target.frame)
    await sleep(120)
    if (!(await ask(target.frame, 'selectAll', [target.index]).catch(() => false))) return false
    if (this.apart(target.frame)) await this.uploads.input(this.page(), { method: 'Input.insertText', params: { text } })
    else await this.page().insertText(text)
    await sleep(150)
    if (enter) await this.stroke('Enter')
    await this.settle()
    return true
  }

  async choose(ref: number, option: string) {
    await this.act()
    const target = this.refs[ref - 1]
    if (!target || !(await ask(target.frame, 'choose', [target.index, option]).catch(() => false))) return false
    await this.settle()
    return true
  }

  async key(name: string) {
    await this.act()
    await this.stroke(name)
    await this.settle()
  }

  /** Scrolls whatever is under the point, so lists inside a page scroll too. */
  async scroll(down: number, x?: number, y?: number) {
    const page = this.page()
    const { width, height } = this.size()
    const spot = { x: Math.round(x ?? width / 2), y: Math.round(y ?? height / 2) }
    if (this.apart((await this.frameAt(spot.x, spot.y)).frame)) {
      await this.act()
      await this.uploads.input(page, { method: 'Input.dispatchMouseEvent', params: { type: 'mouseWheel', ...spot, deltaX: 0, deltaY: Math.round(down * height * 0.8) } })
      return this.settle()
    }
    page.sendInputEvent({ type: 'mouseMove', ...spot })
    page.sendInputEvent({ type: 'mouseWheel', ...spot, deltaX: 0, deltaY: -Math.round(down * height * 0.8), canScroll: true })
    await this.settle()
  }

  async drag(from: { x: number; y: number }, to: { x: number; y: number }) {
    await this.act()
    const page = this.page()
    const at = (step: number) => ({ x: Math.round(from.x + (to.x - from.x) * step), y: Math.round(from.y + (to.y - from.y) * step) })
    if (this.apart((await this.frameAt(from.x, from.y)).frame)) {
      const send = (type: string, step: number, buttons: number) =>
        this.uploads.input(page, { method: 'Input.dispatchMouseEvent', params: { type, ...at(step), button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 } })
      await send('mouseMoved', 0, 0)
      await send('mousePressed', 0, 1)
      for (let step = 1; step <= 12; step++) await send('mouseMoved', step / 12, 1)
      await send('mouseReleased', 1, 0)
      return this.settle()
    }
    page.sendInputEvent({ type: 'mouseMove', ...at(0) })
    page.sendInputEvent({ type: 'mouseDown', ...at(0), button: 'left', clickCount: 1 })
    for (let step = 1; step <= 12; step++) {
      page.sendInputEvent({ type: 'mouseMove', ...at(step / 12), button: 'left', modifiers: ['leftbuttondown'] })
      await sleep(16)
    }
    page.sendInputEvent({ type: 'mouseUp', ...at(1), button: 'left', clickCount: 1 })
    await this.settle()
  }

  async showTab(id: number) {
    const tab = this.tabs.find(t => t.id === id)
    if (!tab) return false
    this.show(tab)
    await this.settle()
    return true
  }

  async wait(seconds: number) { await sleep(Math.min(Math.max(seconds, 0.5), 10) * 1000) }

  stop() { this.tab?.view.webContents.stop() }

  /** Call before quitting, so recent sign-ins are not lost. */
  save() {
    this.library.save()
    this.downloads.kept.save()
    return this.signIns.save()
  }

  /**
   * Gives a mini-app a tab of its own that cannot leave its websites: links, redirects and pop-ups included.
   * The tab closes afterwards if it only read something. As a `guest` it is not signed in anywhere.
   */
  async fenced<T>(allows: (url: string) => boolean, closeAfter: boolean, guest: boolean, work: () => Promise<T>): Promise<T> {
    if (this.pinned) throw new Error('The browser is busy with another mini-app.')
    await this.signIns.restore()
    const before = this.current
    // Nothing passes from one mini-app to the next.
    if (guest) await this.guest().clearData()
    this.pinned = this.addTab(undefined, { allows, readOnly: closeAfter, guest })
    try {
      return await work()
    } finally {
      this.pinned = undefined
      if (closeAfter) {
        this.stopPeeking()
        // Back to the page from before, unless the user moved on.
        if (before && this.tabs.includes(before) && this.current?.allows === allows) this.show(before)
        for (const tab of this.tabs.filter(tab => tab.allows === allows)) this.closeTab(tab)
        // There is no page left behind the preview.
        this.onPeek(undefined)
      }
    }
  }

  /** Shows the window for the user, for example to sign in to a site. */
  async start() {
    await this.signIns.restore()
    if (!this.current) this.addTab()
    const win = this.window()
    this.untuck(win)
    this.onPeek(undefined)
    void this.keepVisible(win)
  }

  /** A window that was made see-through a moment ago can turn see-through again shortly after it was shown. */
  private async keepVisible(win: BrowserWindow) {
    for (let turn = 0; turn < 20; turn++) {
      await sleep(50)
      if (win.isDestroyed() || this.tucked || !win.isFocusable()) return
      if (win.getOpacity() < 1) win.setOpacity(1)
    }
  }

  /** Whether the user has the window in front of them. */
  get onScreen() { return !!this.win && !this.tucked }

  /** Makes it small again. */
  putAway() {
    if (this.win && !this.tucked) this.tuck(this.win)
    this.peek()
  }

  /** A hidden page stops drawing and some sites stop working, so the window is made see-through instead. */
  private tuck(win: BrowserWindow) {
    this.tucked = true
    win.setOpacity(0)
    win.setIgnoreMouseEvents(true)
    win.setFocusable(false)
    win.setSkipTaskbar(true)
    if (process.platform === 'darwin') win.setHiddenInMissionControl(true)
    win.showInactive()
  }

  private untuck(win: BrowserWindow) {
    this.tucked = false
    if (process.platform === 'darwin') win.setHiddenInMissionControl(false)
    win.setSkipTaskbar(false)
    if (!app.isPackaged && process.env.ZAP_UNSEEN) return
    win.setFocusable(true)
    win.setIgnoreMouseEvents(false)
    win.setOpacity(1)
    win.show()
  }

  /** Follows the page in small pictures for a while. Zap works on the full-size page all the same. */
  peek(time = 12_000) {
    this.peekUntil = Date.now() + time
    if (this.peeking) return
    this.peeking = true
    void (async () => {
      while (Date.now() < this.peekUntil) {
        // The first page may still be on its way.
        if (!this.current) { /* Nothing to show yet. */ }
        else if (!this.tucked) this.onPeek(undefined)
        else {
          const image = await Promise.race([this.capture(), sleep(2000).then(() => undefined)])
          if (image && !image.isEmpty() && Date.now() < this.peekUntil) this.onPeek(`data:image/jpeg;base64,${image.resize({ width: 480 }).toJPEG(75).toString('base64')}`)
        }
        await sleep(400)
      }
      this.peeking = false
    })()
  }

  /** A new request starts without the last one's page. */
  stopPeeking() { this.peekUntil = 0 }

  private capture() { return this.page().capturePage().catch(() => undefined) }

  /** Signs out of the site on screen and forgets what it stored. */
  async forgetSite() {
    const page = this.current?.view.webContents
    if (!page || !/^https?:/.test(page.getURL())) return
    await this.session().clearData({ origins: [new URL(page.getURL()).origin] })
    await this.signIns.save()
    page.reload()
  }

  /** Signs out of every site and forgets history and cookies in Zap's browser. */
  async clear() {
    this.win?.destroy()
    await this.session().clearData()
    this.signIns.forget()
    this.downloads.kept.clear()
    this.marked = undefined
    this.library.clearHistory()
    this.host.changed()
  }

  // Input

  private async aim(ref: number) {
    const target = this.refs[ref - 1]
    if (!target) return
    try {
      const spot = await ask(target.frame, 'aim', [target.index])
      const place = await placeOf(target.frame, true)
      return place && { x: spot.x + place.x, y: spot.y + place.y }
    } catch { return undefined }
  }

  /** Frames from other sites run in processes of their own, where ordinary input does not arrive. */
  private apart(frame: WebFrameMain) {
    try { return frame.processId !== this.page().mainFrame.processId } catch { return false }
  }

  private async press(x: number, y: number, frame: WebFrameMain) {
    const page = this.page(), spot = { x: Math.round(x), y: Math.round(y) }
    if (this.apart(frame)) {
      for (const [type, button] of [['mouseMoved', 'none'], ['mousePressed', 'left'], ['mouseReleased', 'left']] as const) {
        await this.uploads.input(page, { method: 'Input.dispatchMouseEvent', params: { type, ...spot, button, clickCount: button === 'none' ? 0 : 1 } })
      }
      return
    }
    page.sendInputEvent({ type: 'mouseMove', ...spot })
    page.sendInputEvent({ type: 'mouseDown', ...spot, button: 'left', clickCount: 1 })
    page.sendInputEvent({ type: 'mouseUp', ...spot, button: 'left', clickCount: 1 })
  }

  private async stroke(name: string) {
    const page = this.page(), keyCode = keys[name]
    if (!keyCode) return
    if (page.focusedFrame && this.apart(page.focusedFrame)) {
      const text = name === 'Enter' ? '\r' : name === 'Space' ? ' ' : undefined
      const params = { key: name === 'Space' ? ' ' : name, code: name, windowsVirtualKeyCode: keyCodes[name] }
      await this.uploads.input(page, { method: 'Input.dispatchKeyEvent', params: { type: text ? 'keyDown' : 'rawKeyDown', ...params, text } })
      await this.uploads.input(page, { method: 'Input.dispatchKeyEvent', params: { type: 'keyUp', ...params } })
      return
    }
    page.sendInputEvent({ type: 'keyDown', keyCode })
    if (name === 'Enter' || name === 'Space') page.sendInputEvent({ type: 'char', keyCode: name === 'Enter' ? '\r' : ' ' })
    page.sendInputEvent({ type: 'keyUp', keyCode })
  }

  private async frameAt(x: number, y: number) {
    let best = { frame: this.page().mainFrame, place: { x: 0, y: 0, width: Infinity, height: Infinity } as Rect }
    // The page around a check already says what it is. Frames that do not answer cannot be used either.
    const all = framesOf(this.page()).filter(frame => frame.parent && !checkFrame(frame.url))
    const answers = await Promise.all(all.map(awake))
    for (const frame of all.filter((_, index) => answers[index])) {
      const place = await placeOf(frame).catch(() => undefined)
      if (!place || x < place.x || y < place.y || x > place.x + place.width || y > place.y + place.height) continue
      // The parent has the last word, because something may cover the frame.
      if (frame.parent !== best.frame) continue
      const above = await ask(best.frame, 'describeAt', [x - best.place.x, y - best.place.y]).catch(() => undefined)
      if (above?.kind === 'frame') best = { frame, place }
    }
    return best
  }

  /** Waits for the page to load and stop changing, but not forever: some pages never rest. */
  private async settle() {
    await sleep(250)
    const start = Date.now()
    while (Date.now() - start < 9000 && this.tab) {
      const page = this.page()
      const waited = Date.now() - start
      const quiet = page.isLoadingMainFrame() ? 0 : await ask(page.mainFrame, 'quietFor', [], 1500).catch(() => 0)
      // Some pages keep a request open for good, and nothing on the page waits for it.
      const requests = [...this.busy.get(page.id)?.values() ?? []].filter(since => Date.now() - since < 5000).length
      if (quiet > 450 && (requests === 0 || waited > 4000)) return
      if (quiet && waited > 6000) return
      await sleep(120)
    }
  }

  private async picture(width: number, height: number, marks: { ref: number; box: Rect }[]) {
    try {
      const shot = await shotWithCovers(() => this.hiddenFrames(this.page()).tops, () => Promise.race([this.capture(), sleep(3000).then(() => undefined)]))
      if (!shot || shot.image.isEmpty() || !this.win) return
      const { image, covers } = shot
      const args = [image.toDataURL(), width, height, marks, covers].map(value => JSON.stringify(value)).join(',')
      return (await this.win.webContents.executeJavaScript(`drawMarks(${args})`)) as string
    } catch { return undefined }
  }

  // Window and tabs

  private page(): WebContents {
    if (!this.tab) throw new Error(this.pinned ? 'The page was closed.' : 'The browser is not open. Open a page first.')
    return this.tab.view.webContents
  }

  private size() {
    const { width, height } = this.tab?.view.getBounds() ?? { width: 1180, height: 760 }
    return { width, height }
  }

  private use(action: ToolbarAction) {
    const page = this.current?.view.webContents
    switch (action.do) {
      case 'go': {
        const typed = action.to.trim()
        const url = /^https?:\/\//i.test(typed) ? typed : /^[^\s/]+\.[^\s]+$/.test(typed) ? `https://${typed}` : `https://duckduckgo.com/?q=${encodeURIComponent(typed)}`
        if (!typed || !isPublicUrl(url, this.extraHost)) return
        const tab = this.current ?? this.addTab()
        tab.going = new URL(url).href
        void tab.view.webContents.loadURL(url).catch(() => {})
        return
      }
      case 'back': return page?.navigationHistory.goBack()
      case 'forward': return page?.navigationHistory.goForward()
      case 'reload': return page?.reload()
      case 'new': return void this.addTab()
      case 'library': return this.library.open()
      case 'mark': return this.site && page ? this.library.toggle(page.getURL(), page.getTitle()) : undefined
      case 'pick': return this.pick()
      case 'menu': return this.win && this.host.menu(action.name === 'site' ? 'site' : 'downloads', this.win)
      case 'show': case 'close': {
        const tab = this.tabs.find(t => t.id === action.tab)
        if (tab) action.do === 'show' ? this.show(tab) : this.closeTab(tab)
      }
    }
  }

  private session() { return session.fromPartition('persist:zap-browser') }

  private guestReady = false
  /** A browser that knows nobody: no sign-ins, and nothing in it is kept on disk. For mini-apps that did not ask for more. */
  private guest() {
    const own = session.fromPartition('zap-guest')
    if (!this.guestReady) this.prepareSession(own)
    this.guestReady = true
    return own
  }

  private window() {
    if (this.win) return this.win
    this.prepareSession()
    const win = (this.win = new BrowserWindow({
      width: 1200, height: 860, minWidth: 560, minHeight: 420, show: false, title: 'Zap Browser', autoHideMenuBar: true,
      webPreferences: { preload: join(import.meta.dirname, '../preload/toolbar.cjs'), sandbox: true, contextIsolation: true },
    }))
    win.on('page-title-updated', event => event.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.webContents.on('did-finish-load', () => this.tell())
    win.on('resize', () => { this.picker.stop(); this.layout() })
    // Closing puts the page away. Zap can go on with it, and the user can open it again.
    win.on('close', event => {
      if (this.leaving) return
      event.preventDefault()
      this.picker.stop()
      this.tuck(win)
      this.peek()
    })
    win.on('closed', () => {
      this.picker.stop()
      if (this.win !== win) return
      const { tabs } = this
      this.win = this.current = undefined
      this.tabs = []
      for (const { view } of tabs) if (!view.webContents.isDestroyed()) view.webContents.close()
    })
    if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/browser.html`)
    else void win.loadFile(join(import.meta.dirname, '../renderer/browser.html'))
    this.tuck(win)
    return win
  }

  private addTab(options?: Electron.WebContentsViewConstructorOptions, limits: Pick<Tab, 'allows' | 'readOnly' | 'opener' | 'guest'> = {}): Tab {
    const { allows, readOnly, guest } = limits
    const win = this.window()
    const view = new WebContentsView({
      ...options,
      webPreferences: {
        ...options?.webPreferences, session: guest ? this.guest() : this.session(), preload: join(import.meta.dirname, '../preload/page.cjs'),
        sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, backgroundThrottling: false,
      },
    })
    const tab: Tab = { id: ++this.nextTab, view, ...limits }
    this.tabs.push(tab)
    view.setBackgroundColor('#ffffff')
    const page = view.webContents
    win.contentView.addChildView(view)
    page.setWindowOpenHandler(({ url }) => url === 'about:blank' || url === '' || (isPublicUrl(url, this.extraHost) && (!allows || allows(url)))
      // Kept as a real new tab, because sign-in and payment windows talk to the page that opened them.
      ? { action: 'allow', createWindow: given => {
        const opened = this.addTab(given as Electron.WebContentsViewConstructorOptions, { allows, readOnly, guest, opener: tab })
        if (this.pinned === tab) this.pinned = opened
        return opened.view.webContents
      } }
      : { action: 'deny' })
    page.on('will-prevent-unload', event => event.preventDefault())
    const tell = () => this.tell()
    page.on('did-navigate', () => {
      tab.going = undefined
      if (this.current === tab) this.picker.stop()
    })
    const visited = (url: string) => { if (siteOf(url)) this.library.visited({ url, title: page.getTitle(), at: Date.now(), byZap: this.driven(tab) }) }
    // The old page's title is still there at this point.
    page.on('did-navigate', (_, url) => { if (siteOf(url)) this.library.visited({ url, title: '', at: Date.now(), byZap: this.driven(tab) }) })
    page.on('did-navigate-in-page', (_, url, main) => { if (main) visited(url) })
    page.on('page-title-updated', (_, title) => this.library.titled(page.getURL(), title))
    page.on('did-start-loading', tell).on('did-stop-loading', tell).on('did-navigate', tell)
    page.on('did-navigate-in-page', tell).on('page-title-updated', tell)
    page.on('render-process-gone', () => { if (!page.isDestroyed()) page.reload() })
    page.on('destroyed', () => this.forget(tab))
    // Sent when a page closes itself, as sign-in windows do. Missing from Electron's types for tabs.
    ;(page as NodeJS.EventEmitter).on('close', () => this.closeTab(tab))
    this.show(tab)
    return tab
  }

  private show(tab: Tab) {
    this.picker.stop()
    this.current = tab
    this.refs = []
    for (const { view } of this.tabs) view.setVisible(view === tab.view)
    this.layout()
    this.tell()
  }

  private closeTab(tab: Tab) {
    this.forget(tab)
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close()
  }

  private forget(tab: Tab) {
    const index = this.tabs.indexOf(tab)
    if (index < 0) return
    this.tabs.splice(index, 1)
    this.win?.contentView.removeChildView(tab.view)
    if (this.current !== tab) return this.tell()
    const next = this.tabs[Math.min(index, this.tabs.length - 1)]
    if (next) this.show(next)
    else this.win?.destroy()
  }

  private layout() {
    if (!this.win || !this.current) return
    const { width, height } = this.win.getContentBounds()
    this.current.view.setBounds({ x: 0, y: barHeight, width, height: Math.max(0, height - barHeight) })
  }

  private tell() {
    if (!this.win || !this.current) return
    const page = this.current.view.webContents
    const state: ToolbarState = {
      language: this.host.language(),
      tabs: this.tabs.map(tab => ({ id: tab.id, title: tab.view.webContents.getTitle(), current: tab === this.current })),
      url: page.getURL(), loading: page.isLoading(),
      back: page.navigationHistory.canGoBack(), forward: page.navigationHistory.canGoForward(), picking: this.picker.active, marked: this.library.has(page.getURL()),
    }
    this.win.setTitle(state.url ? `Zap Browser · ${hostOf(state.url)}` : 'Zap Browser')
    this.win.webContents.send('toolbar-state', state)
  }

  private tidied = false

  private takeDownload(item: Electron.DownloadItem, page?: WebContents): boolean {
    const tab = this.tabs.find(tab => tab.view.webContents === page)
    // Downloads have to come from the public web too, through every redirect.
    const web = item.getURLChain().filter(url => !/^(blob|data):/.test(url))
    if (!tab || !web.every(url => isPublicUrl(url, this.extraHost) && (!tab.allows || tab.allows(url)))) return false
    const address = tab.view.webContents.getURL()
    // A file opened by its address has nothing to do with the page that was there before.
    const site = (tab.going && tab.going === web[0] ? siteOf(web.at(-1)!) : siteOf(address)) || siteOf(tab.opener?.view.webContents.getURL() ?? '') || siteOf(web[0] ?? '')
    // A tab that was only opened to download has nothing to show.
    if (!address && tab.opener) setTimeout(() => {
      if (!this.tabs.includes(tab) || tab.view.webContents.getURL()) return
      if (this.pinned === tab) this.pinned = tab.opener
      const { opener } = tab
      if (opener && this.current === tab && this.tabs.includes(opener)) this.show(opener)
      this.closeTab(tab)
    }, 200)
    const byZap = this.driven(tab)
    const taken = this.downloads.take(item, { site, byZap, into: byZap && !tab.allows ? this.into : undefined, everyTime: !!tab.allows, rule: tab.readOnly ? 'block' : this.rule(site, 'download') })
    this.host.changed()
    return taken
  }

  private prepareSession(own = this.session()) {
    // Some sites switch off features when they see "Electron". Zap still says who it is.
    own.setUserAgent(own.getUserAgent().replace(/ \S+\/\S+(?= Chrome\/)/, '').replace(/ Electron\/\S+/, '') + ` Zap/${app.getVersion()}`)
    own.setPermissionRequestHandler((_, permission, allow) => allow(permission === 'fullscreen'))
    own.setPermissionCheckHandler(() => false)
    own.removeAllListeners('will-download')
    own.on('will-download', (event, item, page) => { if (!this.takeDownload(item, page)) event.preventDefault() })
    if (!this.tidied) this.downloads.tidy()
    this.tidied = true
    // Links, redirects and embedded frames have to stay on the public web too.
    own.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, decide) => {
      const { resourceType: type, webContentsId: page, url } = details
      // Chromium's own PDF viewer is a frame inside the page.
      if (type === 'subFrame' && url.startsWith(pdfViewer)) return decide({})
      if ((type === 'mainFrame' || type === 'subFrame') && !/^(about|blob|data):/.test(url) && !isPublicUrl(url, this.extraHost)) return decide({ cancel: true })
      // Only whole pages: the parts a site loads from elsewhere are its own business.
      const allows = type === 'mainFrame' && this.tabs.find(tab => tab.view.webContents.id === page)?.allows
      if (allows && !/^about:/.test(url) && !allows(url)) return decide({ cancel: true })
      if (page && /^(xhr|script|stylesheet|subFrame)$/.test(type)) {
        if (!this.busy.has(page)) this.busy.set(page, new Map())
        this.busy.get(page)!.set(details.id, Date.now())
      }
      decide({})
    })
    const over = (details: { id: number; webContentsId?: number }) => { this.busy.get(details.webContentsId ?? 0)?.delete(details.id) }
    own.webRequest.onCompleted(over)
    own.webRequest.onErrorOccurred(over)
  }
}

function hostOf(url: string) {
  try { return new URL(url).host } catch { return '' }
}
