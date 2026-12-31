import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import type { BoardRow, BoardRun, BoardSettings, BoardState } from '../core/board'
import { text, type Language } from '../core/catalog'
import { canRepeat, canTrust, firstInputs, kindOf, local } from '../core/miniapp'
import { describeWhen } from '../core/schedule'
import { covers, readService, serviceOf, type Accounts } from './accounts'
import type { MiniApps, MiniRun } from './miniApps'
import type { Scheduler } from './scheduler'

const shown = (run: MiniRun, kind: BoardRun['kind']): BoardRun => ({ app: run.app, kind, schedule: run.schedule, mark: marks[run.result], ok: run.result === 'done', title: run.title, text: run.text, started: run.started })
const marks = { done: '✓', partial: '◐', failed: '✕', stopped: '■', skipped: '–' } as const

/** The window with every workflow and mini-app, where the user can look at them, change them and make new ones. */
export class Board {
  private win?: BrowserWindow
  /** Any of the window can be seen: it is open and not covered, minimized or on another desktop. */
  seen = false

  constructor(
    private scheduler: Scheduler, private apps: MiniApps, private language: () => Language,
    private host: { settings(): BoardSettings; update(): void; set(name: string, value: unknown): void; browser(what: 'open' | 'menu', win: BrowserWindow): void; forget(): void; /** The window came into sight or went out of it. */ moved(): void; openFolder(): void; reload(): void; accounts: Accounts; visit(address: string): void; run(id: string, title: string, inputs: object): void; unseen: boolean },
  ) {
    const mine = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !!this.win && event.sender === this.win.webContents
    ipcMain.handle('board', event => { if (mine(event)) return this.state() })
    ipcMain.handle('board-save', (event, id: unknown, flow: unknown) => { if (mine(event)) return this.scheduler.write(typeof id === 'string' ? id : undefined, flow) })
    ipcMain.handle('board-account', (event, given: unknown) => {
      const { id, service, tag, user, password } = (given ?? {}) as Record<string, unknown>
      if (!mine(event) || [service, tag, user, password].some(value => typeof value !== 'string')) return
      const site = String(service), users = this.users(site)
      const words = this.host.accounts.save({ id: typeof id === 'string' ? id : undefined, service: site, tag: String(tag), user: String(user), password: String(password) }, users.map(({ app }) => app))
      this.refresh()
      return { ok: words === 'accountSaved', text: text(words, this.language()) }
    })
    ipcMain.on('board-account-act', (event, id: unknown, action: unknown) => {
      const account = this.host.accounts.list.find(account => account.id === id)
      if (!mine(event) || !account) return
      if (action === 'remove') this.host.accounts.remove(account.id)
      else if (action === 'open') this.host.visit(`https://${account.service}/`)
      this.refresh()
    })
    ipcMain.on('board-allow', (event, id: unknown, who: unknown, on: unknown) => {
      if (!mine(event) || typeof id !== 'string') return
      const app = (who as { app?: unknown } | undefined)?.app
      if (who === 'direct') this.host.accounts.allowDirect(id, on === true)
      else if (typeof app === 'string' && this.apps.apps.some(({ id }) => id === app)) this.host.accounts.grant(id, app, on === true)
      this.refresh()
    })
    ipcMain.on('board-run', (event, id: unknown, inputs: unknown) => {
      const app = this.apps.apps.find(app => app.id === id)
      if (!mine(event) || !app) return
      const title = local(app.manifest.title, this.language()), given = inputs && typeof inputs === 'object' ? inputs : undefined
      this.host.run(app.id, given || !app.manifest.practice ? title : `${title} · ${text('practise', this.language())}`, given ?? firstInputs(app.manifest))
    })
    ipcMain.on('board-set', (event, name: unknown, value: unknown) => { if (mine(event)) this.host.set(String(name), value) })
    ipcMain.on('board-tell', (event, what: unknown) => {
      if (!mine(event)) return
      if (what === 'folder') this.host.openFolder()
      else if (what === 'reload') this.host.reload()
      else if (what === 'browser') this.host.browser('open', this.win!)
      else if (what === 'browserMenu') this.host.browser('menu', this.win!)
      else if (what === 'forget') this.host.forget()
      else if (what === 'update') this.host.update()
      this.refresh()
    })
    ipcMain.on('board-seen', (event, on: unknown) => { if (mine(event) && !this.host.unseen) this.look(on === true) })
    ipcMain.on('board-act', (event, id: unknown, action: unknown) => {
      const schedule = this.scheduler.list.find(s => s.id === id)
      if (!mine(event) || !schedule) return
      if (action === 'on' || action === 'off') this.scheduler.setEnabled(schedule.id, action === 'on')
      else if (action === 'remove') this.scheduler.remove(schedule.id)
      else if (action === 'run') this.scheduler.startNow(schedule.id)
      else if (action === 'stop' && this.scheduler.current === schedule.id) this.scheduler.halt()
    })
  }

  /** The mini-apps that can sign in to a service. */
  private users(service: string) {
    return this.apps.apps.filter(({ manifest }) => {
      const own = readService(service) ?? service, { signIn, signedIn, sites = [] } = manifest
      return (signIn && covers(own, serviceOf(signIn))) || (signedIn && sites.some(site => covers(own, site) || covers(site, own)))
    })
      .map(({ id, manifest }) => ({ app: id, title: local(manifest.title, this.language()) }))
  }

  state(): BoardState {
    const language = this.language()
    const runs = this.apps.runs().map(run => { const mini = this.apps.apps.find(app => app.id === run.app); return shown(run, mini ? kindOf(mini.manifest) : 'web') })
    const rows = this.scheduler.list.map((schedule): BoardRow => {
      const { progress } = schedule, running = this.scheduler.current === schedule.id, own = runs.filter(run => run.schedule === schedule.id)
      const steps = [{ app: schedule.app, inputs: schedule.inputs, retry: schedule.retry }, ...schedule.then ?? []].map((step, at) => {
        const mini = this.apps.apps.find(app => app.id === step.app), done = (progress?.steps ?? schedule.lately)?.[at]
        return { ...step, title: mini ? local(mini.manifest.title, language) : step.app, kind: mini ? kindOf(mini.manifest) : 'web' as const, state: done?.state, tries: done?.tries }
      })
      return {
        id: schedule.id, name: schedule.name, title: schedule.name ?? steps.map(step => step.title).join(' → '), when: describeWhen(schedule.when, language), time: schedule.when, due: schedule.due, next: progress?.next,
        state: running ? 'running' : progress?.next ? 'retrying' : schedule.enabled ? 'waiting' : 'off', steps, late: schedule.late, onlyChanges: schedule.onlyChanges, trusted: !!schedule.trust,
        runs: own.slice(0, 12),
        // An alert to the user themselves is not a thing to look out for.
        acts: steps.some(step => { const mini = this.apps.apps.find(app => app.id === step.app)?.manifest; return !!mini && (mini.changes || mini.via === 'kakaotalk') }),
      }
    })
    // Soonest first, and the ones that are off at the end.
    const soon = (row: BoardRow) => row.next ?? row.due ?? '9'
    rows.sort((a, b) => soon(a).localeCompare(soon(b)))
    const { list } = this.host.accounts
    const stateOf = (app: string, service: string) => {
      const own = list.find(account => covers(account.service, service) && account.apps.includes(app))
      return !own?.password ? 'none' as const : own.refused ? 'refused' as const : 'ready' as const
    }
    const apps = this.apps.apps.map(app => {
      const { title, summary, version, sites = [], apps = [], inputs = [], changes, limit, signIn, signedIn, practice } = app.manifest
      return {
        id: app.id, title: local(title, language), summary: local(summary, language), kind: kindOf(app.manifest), version, builtIn: app.builtIn, uses: [...sites, ...apps.map(({ name }) => name)],
        inputs: inputs.map(input => ({ ...input, label: local(input.label, language), names: input.names && Object.fromEntries(Object.entries(input.names).map(([option, words]) => [option, local(words, language)])) })), changes: !!changes, repeats: canRepeat(app), limit: canTrust(app) ? local(limit!, language) : undefined,
        signedIn: !!signedIn,
        practice: !!practice && canTrust(app),
        account: signIn ? { service: serviceOf(signIn), state: stateOf(app.id, serviceOf(signIn)) } : undefined,
      }
    })
    return { accounts: this.host.accounts.view(service => this.users(service)), settings: this.host.settings(), runs, language, rows, apps, problems: this.apps.problems }
  }

  owns(sender: Electron.WebContents) { return !!this.win && !this.win.isDestroyed() && sender === this.win.webContents }

  send(channel: string, ...values: unknown[]) { if (this.win && !this.win.isDestroyed()) this.win.webContents.send(channel, ...values) }

  /** Puts the talk in the window on screen, ready for typing. */
  talk() {
    this.open()
    this.send('board-talk')
  }

  /** Puts one run of a workflow on screen. */
  showRun(id: string, started: string) {
    this.open()
    this.send('board-run-shown', id, started)
  }

  private look(on: boolean) {
    if (on === this.seen) return
    this.seen = on
    this.host.moved()
  }

  refresh() {
    if (!this.win) return
    this.win.setTitle(text('boardTitle', this.language()))
    this.win.webContents.send('board-state', this.state())
  }

  open() {
    // A test copy is never on screen, so it only acts as if it were.
    const show = () => (this.host.unseen ? this.look(true) : this.win?.show())
    if (this.win) return void show()
    const win = (this.win = new BrowserWindow({
      width: 1160, height: 720, minWidth: 800, minHeight: 480, show: false, title: text('boardTitle', this.language()), autoHideMenuBar: true, backgroundColor: '#101013',
      webPreferences: { preload: join(import.meta.dirname, '../preload/board.cjs'), sandbox: true, contextIsolation: true },
    }))
    win.on('page-title-updated', event => event.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.on('closed', () => {
      this.win = undefined
      this.look(false)
    })
    // Otherwise the page's own title takes over.
    win.webContents.on('did-finish-load', () => this.refresh())
    win.once('ready-to-show', show)
    if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/board.html`)
    else void win.loadFile(join(import.meta.dirname, '../renderer/board.html'))
  }
}
