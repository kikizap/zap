import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, powerSaveBlocker, safeStorage, screen, shell, Tray } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import trayIcon from '../../resources/tray.png?asset'
import trayIconLarge from '../../resources/tray@2x.png?asset'
import { brainNames, type Activity, type BrainName, type Decision, type Question, type Settings } from '../core/bridge'
import { languages, text, type Language, type TextKey } from '../core/catalog'
import { computerModes, judgeApp, type ComputerMode } from '../core/apps'
import { staysAwake } from '../core/awake'
import { plain } from '../core/format'
import { isLasting } from '../core/guard'
import { canTrust, isPractice as rehearses, kindOf, local, withinSites, type MiniApp } from '../core/miniapp'
import type { About, Outcome } from '../core/conversation'
import { describeLook, readLook } from '../core/look'
import { Talks, type TalkAct } from '../core/talks'
import { Browser } from './browser'
import { browserItems, downloadItems, siteItems } from './browserMenus'
import { ClaudeBrain } from './claudeBrain'
import { CodexBrain } from './codexBrain'
import { Computer } from './computer'
import { findProgram } from './findPrograms'
import { load, save, type Saved } from './settings'
import { loadTalks, saveTalks } from './talkFile'
import { layout } from './persona'
import { runCode } from './codeRoom'
import { askings, byHand, hear, settles, type Asking, type Said } from '../core/consent'
import { isPublic } from './edition'
import { beforeUpdate, Updates } from './updates'
import { MiniApps, isMiniAppTool, type MiniRun } from './miniApps'
import { Board } from './board'
import { Accounts, covers, serviceOf, signIn, type Account } from './accounts'
import { deliver, signInKakao } from './kakaoTalk'
import { isReminderTool, Reminders } from './reminders'
import { Scheduler } from './scheduler'
import { checkDone, Toolbox, type Fence, type ToolResult } from './toolbox'
import type { TurnBrain } from './turnBrain'

const isMac = process.platform === 'darwin'
/** Other apps are used through Codex's own Computer Use. */
const usesApps = isMac && !isPublic
/** Development only: a test copy runs without being seen, and never takes the user's keys or clicks. */
const unseen = !app.isPackaged && !!process.env.ZAP_UNSEEN
const size = { width: 480, height: 560 }
/** How much of the window's bottom-right corner the small Zap takes up. */
const small = { width: 110, height: 100 }

let win: BrowserWindow
let tray: Tray
let menu: Menu
let saved: Saved
let isOpen = false
let quitting = false
const settingsFile = () => join(app.getPath('userData'), 'settings.json')
const visible = (): Settings => ({
  language: saved.language,
  brains: installed(), brain: chosen(),
})
/** The user put Zap away in the menu. */
let putAway = false
/** Zap was called out for one thing, although the dashboard is on screen. */
let called = false
/** Zap is in one place at a time. While any of the dashboard can be seen he is in there. */
const isHere = () => called || !board.seen
function settle() {
  if (quitting || win.isDestroyed()) return
  tell('here', isHere())
  if (isHere() && !putAway) win.showInactive()
  else win.hide()
  buildMenu()
}
/** Brings Zap to the desktop. */
function reveal() {
  putAway = false
  called = board.seen
  settle()
  if (!unseen) win.show()
}
/** Sends to Zap's window, or nowhere once it is gone: work can still finish while the app is quitting. */
function tell(channel: string, ...values: unknown[]) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...values)
}
/** The same for both places where the talk can be on screen. */
function tellBoth(channel: string, ...values: unknown[]) {
  tell(channel, ...values)
  board.send(channel, ...values)
}
const say = (key: TextKey) => text(key, saved.language)

const folder = (name: string) => join(app.getPath('userData'), name)
/** Development only: a local page to practise on. */
const practiceHost = app.isPackaged ? undefined : process.env.ZAP_PRACTICE_HOST
const vault = {
  ready: () => safeStorage.isEncryptionAvailable(),
  lock: (words: string) => safeStorage.encryptString(words),
  open: (data: Buffer) => safeStorage.decryptString(data),
}
const browser = new Browser({
  folder: app.getPath('userData'), downloads: () => app.getPath('downloads'), vault, practiceHost, unseen, language: () => saved.language,
  // A website must not push aside a question the user is reading.
  ask: async (question, signal) => {
    while (decide && !signal.aborted) await new Promise(resolve => setTimeout(resolve, 300))
    return signal.aborted ? false : askUser(question, signal)
  },
  pickFiles: async (site, many) => {
    // Test copies stay out of sight, so their file is chosen beforehand.
    if (unseen) return process.env.ZAP_PRACTICE_FILE ? [process.env.ZAP_PRACTICE_FILE] : []
    app.focus({ steal: true })
    const words = say('pickFiles').replace('{site}', () => site)
    return (await dialog.showOpenDialog({ title: words, message: words, properties: many ? ['openFile', 'multiSelections'] : ['openFile'] })).filePaths
  },
  pickFolder: async () => {
    if (unseen) return process.env.ZAP_PRACTICE_FOLDER
    app.focus({ steal: true })
    return (await dialog.showOpenDialog({ title: say('addFolder'), message: say('addFolderAbout'), properties: ['openDirectory', 'createDirectory'] })).filePaths[0]
  },
  tooMuch: () => { if (!unseen) void dialog.showMessageBox({ type: 'info', message: say('folderTooMuch') }) },
  pickPlace: async suggested => {
    if (unseen) return
    app.focus({ steal: true })
    return (await dialog.showSaveDialog({ defaultPath: suggested })).filePath || undefined
  },
  // The page is what the user is looking at, so the answer comes up next to it and not in the dashboard.
  askAbout: question => {
    reveal()
    tell('open')
    void talks.send(question)
  },
  changed: () => { if (tray) buildMenu() },
  menu: (name, window) => Menu.buildFromTemplate(name === 'site' ? siteItems(browser, say, browser.site) : downloadItems(browser, say, window)).popup({ window }),
})
const report = (activity: Activity) => {
  if (!unattended) talks.note(activity)
  // During a schedule the user may be looking elsewhere.
  if (activity.doing === 'waiting' && unattended) notify(say('needsYou'), say('doingWaiting').replace('{site}', activity.host), () => void browser.start())
}
browser.onPeek = picture => tellBoth('peek', picture)
/** The same, for work in the browser, which the user can follow in the preview. */
const reportPage = (activity: Activity) => {
  report(activity)
  browser.peek()
}
const toolbox = new Toolbox(browser, reportPage, askUser, practiceHost, undefined, {
  tools: () => [...miniApps.tools(), ...scheduler.tools(), ...(isMac ? reminders.tools() : [])],
  run: (name, input, signal) => {
    if (isReminderTool(name)) return reminders.call(name, input, signal)
    if (name.startsWith('schedule_')) return scheduler.call(name, input, signal)
    return isMiniAppTool(name) ? miniApps.call(name, input, signal) : Promise.resolve({ ok: false, text: 'There is no such tool.' })
  },
}, { patience: () => 5 * 60_000, signIn: signInHere })

/** How long a question waits when a schedule asked it and nobody may be there. */
const patience = 10 * 60_000
let unattended = false, unanswered = false
/** A site whose "are you human?" check nobody did during a schedule. */
let missedCheck = ''
const gaveUp = (site: string) => {
  if (!unattended) return
  unanswered = true
  missedCheck = site
}

let decide: ((decision: Decision) => void) | undefined
/** What the user said in the request that is under way, and what they agreed to on the way. */
let heard: { said: Said; agreed: Set<string> } | undefined
async function hearing<T>(said: Said, work: () => Promise<T>): Promise<T> {
  const mine = heard = { said, agreed: new Set<string>() }
  try { return await work() } finally { if (heard === mine) heard = undefined }
}

function askUser(question: Question, signal: AbortSignal): Promise<boolean> {
  const { remember, act, host } = question, again = act && act !== 'user' && !question.to ? `${act} ${host}` : ''
  if (remember && saved.trusted.includes(remember)) return Promise.resolve(true)
  const mine = heard
  if (saved.asking === 'needed' && (settles(mine?.said, question) || (again && mine?.agreed.has(again)))) return Promise.resolve(true)
  decide?.('no')
  return new Promise(resolve => {
    let timer: NodeJS.Timeout | undefined
    const finish = (decision: Decision) => {
      clearTimeout(timer)
      decide = undefined
      keepAwake()
      signal.removeEventListener('abort', giveUp)
      talks.ask(undefined)
      if (decision === 'always' && remember && !browser.settings.trust(remember)) update({ trusted: [...saved.trusted, remember].slice(-500) })
      if (decision !== 'no' && again) mine?.agreed.add(again)
      resolve(decision !== 'no')
    }
    const giveUp = () => finish('no')
    signal.addEventListener('abort', giveUp)
    decide = finish
    keepAwake()
    if (win.isDestroyed()) return finish('no')
    if (unattended) {
      timer = setTimeout(() => {
        unanswered = true
        finish('no')
      }, patience)
      notify(say('needsYou'), `${question.name} · ${question.host}`, summon)
    }
    // The dashboard shows it by itself.
    if (!board.seen) reveal()
    talks.ask(question)
  })
}

const computer = new Computer(folder('computer-work'), {
  mode: () => saved.computer,
  report: activity => talks.note(activity),
  ask: askUser,
  working: on => {
    // Zap is not the active app while it uses another one, so Esc has to work from anywhere.
    if (on) globalShortcut.register('Escape', () => talks.stop())
    else globalShortcut.unregister('Escape')
  },
})
const brains: { codex: CodexBrain; claude: TurnBrain } = {
  codex: new CodexBrain(toolbox, folder('codex-work'), () => findProgram('codex'), undefined, undefined, usesApps ? computer : undefined),
  claude: new ClaudeBrain(toolbox, folder('claude-work'), () => findProgram('claude')),
}
/** Small programs for what only the Mac itself can do. Built from native/. */
const native = (name: string) => (app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), 'build/native', name))
const kakaoHelper = () => native('zap-kakao')
const reminders = new Reminders({ program: () => native('zap-reminders'), ask: askUser, say })
const accounts = new Accounts(folder('accounts'), vault)
const accountName = ({ service, tag }: Account) => [service === 'com.kakao.KakaoTalkMac' ? 'KakaoTalk' : service, tag].filter(Boolean).join(' · ')

/** Signs in with a saved account on the page that is open, when the AI asks. It learns only whether that worked. */
async function signInHere(wanted: string, signal: AbortSignal): Promise<ToolResult> {
  const found = accounts.forPage(browser.address), chosen = wanted ? found.filter(account => account.tag === wanted) : found
  if (!chosen.length) return { ok: false, text: 'The user has saved no such account for this page. Open the sign-in page first if this is not it, or use browser_hand_over so that they can sign in themselves.' }
  if (chosen.length > 1) return { ok: false, text: `There are several accounts. Ask the user which one, and pass it as account: ${chosen.map(({ tag }) => tag || '(no name)').join(', ')}` }
  const account = chosen[0]!, { host } = new URL(browser.address)
  if (account.refused) return { ok: false, text: 'The site did not accept this account before. The user has to correct it under Accounts in the dashboard.' }
  if (!accounts.knows(account, host)) {
    if (!(await askUser({ doing: 'account', name: host, host: accountName(account) }, signal))) return { ok: false, text: 'The user said no to signing in at this address. Do not try this another way. Tell them where things stand.' }
    accounts.allowHost(account.id, host)
  }
  if (signal.aborted) return { ok: false, text: 'The user stopped this.' }
  report({ doing: 'acting', host: say('signingIn') })
  const outcome = await signIn(browser, account, host, undefined, signal)
  accounts.used(account.id, say('accountDirect'), outcome === 'ok', outcome === 'accountRefused')
  board.refresh()
  if (outcome === 'ok') return { ok: true, text: 'Signed in. Look at the page with browser_read and go on.' }
  return { ok: false, text: outcome === 'accountRefused' ? 'The site did not accept the account. Do not try again. Tell the user to correct it under Accounts in the dashboard.' : 'Zap could not sign in here by itself. Use browser_hand_over so that the user can do it.' }
}
const miniApps = new MiniApps(
  app.isPackaged ? join(process.resourcesPath, 'miniapps') : join(app.getAppPath(), 'miniapps'), folder('miniapps'), folder('miniapp-runs.json'),
  {
    language: () => saved.language,
    approve: ({ id, hash, manifest }, signal) => askUser({
      doing: 'installing', name: local(manifest.title, saved.language), host: [...manifest.sites!, ...manifest.apps!.map(a => a.name), ...(manifest.signedIn ? [say('usesSignIn')] : [])].join(', '),
      remember: `miniapp ${id} ${hash}`,
    }, signal),
    known: ({ id, hash }) => saved.trusted.includes(`miniapp ${id} ${hash}`),
    agree: async (mini, signal) => {
      const { title, summary, changes } = mini.manifest
      const uses = [...mini.manifest.sites!, ...mini.manifest.apps!.map(a => a.name), ...(mini.manifest.signedIn ? [say('usesSignIn')] : []), ...(changes ? [say('mayChange')] : [])].join(', ')
      const agreed = await askUser({ doing: 'saving', name: local(title, saved.language), host: `${local(summary, saved.language)}\n${uses}`, act: 'save' }, signal)
      if (agreed) update({ trusted: [...saved.trusted, `miniapp ${mini.id} ${mini.hash}`].slice(-500) })
      return agreed
    },
    saved: () => { if (tray) buildMenu() },
    report: title => report({ doing: 'acting', host: title }),
    perform,
    unanswered: scheduled => {
      const before = unanswered
      unattended = scheduled
      unanswered = false
      missedCheck = ''
      return before
    },
  },
)

const unmark = { done: '✓', partial: '◐', failed: '✕', stopped: '■', skipped: '–' } as const
let talking = 0
const scheduler = new Scheduler(folder('schedules.json'), miniApps, {
  language: () => saved.language,
  now: () => new Date(),
  busy: () => talking > 0,
  confirm: ({ when, title, inputs, more, plan, to, free }, signal) => askUser({
    act: free ? 'user' : to.length ? 'send' : 'later', to,
    doing: 'scheduling', name: when, host: [[title, inputs].filter(Boolean).join(' · '), more].filter(Boolean).join('\n'),
    plan: plan.map(step => { const mini = miniApps.apps.find(({ id }) => id === step.app); return { ...step, kind: mini ? kindOf(mini.manifest) : 'web' } }),
  }, signal),
  stillWanted: (title, when, signal) => {
    unattended = true
    return askUser({ doing: 'late', name: title, host: when }, signal).finally(() => { unattended = false })
  },
  // The first notification makes the computer ask whether Zap may send any. Better now than when a result is due.
  added: line => notify(say('scheduled'), line, () => board.open()),
  notify: run => {
    const title = run.result === 'done' ? run.title : `${unmark[run.result]} ${run.title}`
    notify(title, run.text, () => showRun(run))
    unseenRuns.unshift(run)
    tell('news', unseenRuns.length)
  },
  changed: () => {
    keepAwake()
    if (tray) buildMenu()
    board.refresh()
  },
  showBoard: () => board.open(),
})
const board: Board = new Board(scheduler, miniApps, () => saved.language, {

  unseen, accounts, visit: address => void browser.visit(address), openFolder: () => void shell.openPath(miniApps.folder), reload: reloadApps,
  moved: () => {
    called = false
    settle()
  },
  settings: () => ({
    brain: chosen(), brains: installed(), language: saved.language, version: app.getVersion(), update: updates.ready, computer: usesApps ? saved.computer : undefined, asking: saved.asking, stayAwake: saved.stayAwake,
    openAtLogin: app.isPackaged ? app.getLoginItemSettings().openAtLogin : undefined, trusts: saved.trusted.length > 0 || browser.settings.trusts,
  }),
  set: (name, value) => {
    if (name === 'brain' && installed().some(brain => brain === value)) choose(value as BrainName)
    else if (name === 'language' && languages.some(language => language === value)) update({ language: value as Language })
    else if (name === 'computer' && computerModes.some(mode => mode === value)) update({ computer: value as ComputerMode })
    else if (name === 'asking' && askings.some(asking => asking === value)) update({ asking: value as Asking })
    else if (name === 'stayAwake') update({ stayAwake: value === true })
    else if (name === 'openAtLogin' && app.isPackaged) app.setLoginItemSettings({ openAtLogin: value === true })
    board.refresh()
  },
  update: () => updates.restart(),
  forget: () => { browser.settings.distrust(); update({ trusted: [] }) },
  browser: (what, window) => what === 'open' ? void browser.start() : Menu.buildFromTemplate(browserItems(browser, say)).popup({ window }),
  run: (id, title, inputs) => {
    board.talk()
    void talks.perform(title, () => {
      running?.abort()
      const { signal } = running = new AbortController()
      return inTurn(() => hearing(byHand(inputs), () => miniApps.run(id, inputs, signal)), { ok: false, text: '' })
    })
  },
})

const updates = new Updates({ busy: () => talks.working || talking > 0 || scheduler.running, changed: () => board.refresh() })

const talks: Talks = new Talks({
  now: () => new Date(), id: () => randomUUID().slice(0, 8), answer, save: list => saveTalks(folder('talks.json'), list),
  cancel: () => {
    turn++
    running?.abort()
    replying?.abort()
    for (const name of brainNames) brains[name].cancel()
  },
  changed: () => tellBoth('talk', talks.view), typing: words => tellBoth('typing', words), flows: () => scheduler.list.map(({ id }) => id),
}, loadTalks(folder('talks.json')))

let turn = 0, running: AbortController | undefined, replying: AbortController | undefined
/** Lets a scheduled run finish first. A request that was stopped or replaced while waiting never starts. */
async function inTurn<T>(work: () => Promise<T>, dropped: T): Promise<T> {
  const mine = ++turn
  talking++
  keepAwake()
  try {
    await scheduler.free()
    return mine === turn ? await work() : dropped
  } finally {
    talking--
    keepAwake()
  }
}

async function answer(message: string, about: About, onText: (text: string) => void): Promise<Outcome> {
  const name = chosen(), { language } = saved
  if (!name) return { ok: false, failure: 'noBrain' }
  browser.stopPeeking()
  replying?.abort()
  const { signal } = replying = new AbortController()
  const before = talks.view.lines.filter(({ from }) => from === 'me').at(-2)?.text
  return inTurn(() => hearing(hear(message, before), async () => {
    toolbox.begin()
    let outcome = await brains[name].reply(browser.withSelection(message.slice(0, 8000)), language, onText, about)
    // The AI may stop in front of an "are you human?" check without handing it over.
    for (let turn = 0; turn < 2 && outcome.ok && (await toolbox.leftover(signal)); turn++) {
      onText('')
      outcome = await brains[name].reply(checkDone, language, onText, about)
    }
    return outcome
  }), { ok: false, failure: 'brainUnavailable' })
}

/** Results the user has not opened yet, newest first. The computer does not say when it keeps a notification from them. */
const unseenRuns: MiniRun[] = []

let blocker: number | undefined
/** Keeps the computer, but not its screen, from falling asleep by itself. Closing a laptop still does. */
function keepAwake() {
  const stay = !quitting && staysAwake({
    working: (talking > 0 && !decide) || (scheduler.running && !decide),
    expecting: saved.stayAwake && scheduler.list.some(({ enabled, due }) => enabled && due),
    onBattery: powerMonitor.isOnBatteryPower(),
  })
  if (stay === (blocker !== undefined)) return
  if (stay) blocker = powerSaveBlocker.start('prevent-app-suspension')
  else {
    powerSaveBlocker.stop(blocker!)
    blocker = undefined
  }
}

function showRun(run: MiniRun) {
  const { title, result, text: words } = run
  const at = unseenRuns.findIndex(({ started, app }) => started === run.started && app === run.app)
  if (at >= 0) unseenRuns.splice(at, 1)
  tell('news', unseenRuns.length)
  if (board.seen && run.schedule) return board.showRun(run.schedule, run.started)
  reveal()
  tell('result', { title, ok: result === 'done', text: words })
}

function notify(title: string, body: string, open: () => void) {
  // Test copies must not disturb the user.
  if (unseen || !Notification.isSupported()) return
  const note = new Notification({ title, body: plain(body).slice(0, 300) })
  note.on('click', open)
  shownNotes.add(note)
  note.on('close', () => shownNotes.delete(note))
  note.on('failed', (_, error) => {
    shownNotes.delete(note)
    console.error('Could not show a notification:', error)
  })
  note.show()
}
/** Kept until they are closed, or clicking them would do nothing. */
const shownNotes = new Set<Notification>()

/** Whether a mini-app may work as the user on its sites. Once an account is saved there, the switches under Accounts decide. */
async function mayBeUser(mini: MiniApp, signal: AbortSignal): Promise<boolean> {
  const { sites = [] } = mini.manifest
  for (const service of new Set(accounts.list.map(({ service }) => service))) {
    const all = accounts.list.filter(account => account.service === service)
    if (!sites.some(site => covers(service, site) || covers(site, service)) || all.some(({ apps }) => apps.includes(mini.id))) continue
    // Nobody may be there to ask during a schedule.
    if (unattended || !(await askUser({ doing: 'account', name: local(mini.manifest.title, saved.language), host: accountName(all[0]!) }, signal))) return false
    accounts.grant(all[0]!.id, mini.id, true)
  }
  return true
}

/** Finds the account a mini-app may use, asks if it has none yet, and signs in once. */
async function signInFor(mini: MiniApp, enter: (account: Account) => Promise<TextKey | 'ok'>, signal: AbortSignal): Promise<TextKey | 'ok'> {
  const all = accounts.forService(serviceOf(mini.manifest.signIn!)).filter(account => account.password)
  let account = all.find(({ apps }) => apps.includes(mini.id))
  const title = local(mini.manifest.title, saved.language)
  if (!account && all[0]) {
    if (!(await askUser({ doing: 'account', name: title, host: accountName(all[0]) }, signal))) return 'accountMissing'
    account = all[0]
    accounts.grant(account.id, mini.id, true)
  }
  if (!account) return 'accountMissing'
  if (account.refused) return 'accountRefused'
  report({ doing: 'acting', host: say('signingIn') })
  const outcome = await enter(account)
  accounts.used(account.id, title, outcome === 'ok', outcome === 'accountRefused')
  board.refresh()
  return outcome
}

/** Runs any mini-app by what it declares. The ways to run are here, and what to do is in the mini-app. */
async function perform(mini: MiniApp, inputs: Record<string, string | number>, signal: AbortSignal, trusted: boolean): Promise<ToolResult> {
  const { runs, sites = [], apps = [], opens, changes, title } = mini.manifest
  if (runs === 'open' && opens) {
    if ('url' in opens) await shell.openExternal(opens.url)
    else {
      const target = apps.find(a => a.id === opens.app)!
      if (!isMac || judgeApp({ app: target.id, name: target.name }, 'auto') !== 'allow') return { ok: false, text: 'Zap cannot open this app.' }
      const missing = await new Promise<boolean>(resolve => execFile('/usr/bin/open', ['-b', target.id], error => resolve(!!error)))
      if (missing) return { ok: false, text: `${target.name}: ${say('appMissing')}` }
    }
    return { ok: true, text: `${local(title, saved.language)}: ${say('opened')}` }
  }
  if (runs === 'send') {
    if (!isMac) return { ok: false, text: say('talkNoHelper') }
    if (mini.manifest.via === 'reminders') return reminders.alert(String(inputs.message ?? ''), inputs.minutes, signal)
    const to = String(inputs.to ?? '').trim(), words = String(inputs.message ?? '')
    // In a workflow the user chose who gets it. Everywhere else they have to name them, or see the message first.
    if (!unattended && !(await askUser({ doing: 'sending', name: to || say('talkMe'), text: words, host: 'KakaoTalk', act: to ? 'send' : 'none', to: to ? [to] : undefined }, signal))) return { ok: false, text: say('talkNo') }
    // By themselves, workflows only use the saved account: nobody may be there to sign in.
    const handOver = (why: TextKey) => {
      if (unattended) return Promise.resolve(false)
      execFile('/usr/bin/open', ['-b', 'com.kakao.KakaoTalkMac'], () => { /* The question says what to do. */ })
      return askUser({ doing: 'handing', name: say('talkHand'), host: say(why) }, signal)
    }
    const enter = () => signInFor(mini, async ({ user, password }) => {
      const { ok, words, refused } = await signInKakao(kakaoHelper(), user, password!, signal)
      return ok ? 'ok' : refused ? 'accountRefused' : words
    }, signal)
    const sent = await deliver(kakaoHelper(), to, words, signal, enter, handOver)
    return { ok: sent.ok, text: say(sent.words).replace('{name}', () => to || say('talkMe')), final: sent.unsure }
  }
  const task = `${mini.guide}\n\nInputs: ${JSON.stringify(inputs)}\nReport in ${saved.language === 'ko' ? 'Korean' : 'English'}. ${layout}`
  if (apps.length && !sites.length) return brains.codex.useApps(task, apps.map(a => a.id), signal)
  // Without a yes it would be the user on these sites all the same, because the browser stays signed in.
  if (mini.manifest.signedIn && !(await mayBeUser(mini, signal))) return { ok: false, text: say('accountDenied') }
  const allows = (url: string) => withinSites(url, sites) || (!!practiceHost && isPractice(url))
  const fence: Fence = { allows, changes: !!changes, pictures: runs !== 'code' }
  const rehearsal = canTrust(mini) && rehearses(mini.manifest, inputs)
  // Agreed to once, when the schedule was made. Everything else, such as another site, is still asked.
  const ask: typeof askUser = (question, stop) => rehearsal && question.doing !== 'viewing' ? Promise.resolve(question.doing === 'clicking' && !isLasting(question.name)) : trusted && question.doing === 'clicking' && sites.some(site => question.host === site || question.host.endsWith(`.${site}`)) ? Promise.resolve(true) : askUser(question, stop)
  const tools = new Toolbox(browser, reportPage, ask, practiceHost, fence, undefined, { patience: () => (unattended ? patience : 2 * 60_000), gaveUp })
  const guided = async () => {
    const start = (goal: string) => brains.codex.carryOut(goal, tools, signal, apps.map(a => a.id))
    let result = await start(task)
    if (await tools.leftover(signal)) result = await start(`${task}\n\n${checkDone}`)
    return result
  }
  // Once in a run is enough, whatever the code asks for.
  let tried = false
  const enter = mini.manifest.signIn ? async () => {
    if (tried) return say('accountPage')
    tried = true
    const outcome = await signInFor(mini, account => signIn(browser, account, new URL(mini.manifest.signIn!).host, mini.manifest.signIn!, signal), signal)
    return outcome === 'ok' ? undefined : say(outcome)
  } : undefined
  const result = await browser.fenced(allows, !changes, !mini.manifest.signedIn, () => mini.code !== undefined
    ? runCode(mini.code, inputs, saved.language, tools, signal, undefined, enter)
    : guided())
  return missedCheck ? { ...result, text: `${say('checkMissed').replace('{site}', () => missedCheck)}\n${result.text}` } : result
}
const isPractice = (url: string) => { try { return new URL(url).host === practiceHost } catch { return false } }

const installed = () => brainNames.filter(name => (name === 'codex' || !isPublic) && findProgram(name))

/** The user's pick, or the only program there is to pick. */
function chosen(): BrainName | undefined {
  const found = installed()
  return saved.brain ?? (found.length === 1 ? found[0] : undefined)
}

function choose(name: BrainName) {
  const before = chosen()
  update({ brain: name })
  if (before && before !== name) brains[before].quit()
}

/** `corner` is the window's bottom-right point, where Zap stands. */
function place(corner: { x: number; y: number }) {
  // Displays can change while the app is quitting.
  if (win.isDestroyed()) return
  const area = screen.getDisplayNearestPoint(corner).workArea
  // The speech bubble needs the whole window on screen. The small Zap only needs itself.
  const need = isOpen ? size : small
  const x = Math.round(Math.min(Math.max(corner.x, area.x + need.width), area.x + area.width))
  const y = Math.round(Math.min(Math.max(corner.y, area.y + need.height), area.y + area.height))
  win.setBounds({ x: x - size.width, y: y - size.height, ...size })
}

function home() {
  const area = screen.getPrimaryDisplay().workArea
  return saved.corner ?? { x: area.x + area.width - 12, y: area.y + area.height - 12 }
}

function update(change: Partial<Saved>) {
  saved = { ...saved, ...change }
  save(settingsFile(), saved)
  tell('settings', visible())
  // Also builds the menu again.
  browser.refresh()
  board.refresh()
  keepAwake()
}

/** The user is about to ask something, so the brain gets ready while they type. */
function warm() {
  const name = chosen()
  if (name && !scheduler.running && !talks.working) brains[name].warm(talks.view.id)
}

/** Opens Zap from anywhere, ready for typing. */
const openKeys = 'Alt+Shift+Space'
function summon() {
  if (board.seen) return board.talk()
  reveal()
  tell('open')
}

/** The brains learn about mini-apps when they start, so they start again. */
function reloadApps() {
  miniApps.load()
  for (const name of brainNames) brains[name].quit()
  buildMenu()
}

function buildMenu() {
  if (quitting) return
  tray.setToolTip('Zap')
  menu = Menu.buildFromTemplate([
    { label: say('talkToZap'), accelerator: openKeys, registerAccelerator: false, click: summon },
    { label: say('openBoard'), click: () => board.open() },
    { label: say('browserMenu'), click: () => void browser.start() },
    ...(scheduler.running ? [{ label: say('stop'), click: () => scheduler.halt() }] : []),
    { type: 'separator' },
    { label: say(putAway ? 'showZap' : 'hideZap'), click: () => { putAway = !putAway; settle() } },
    { label: say('quit'), click: () => app.quit() },
  ])
  tray.setContextMenu(menu)
}

function createWindow() {
  win = new BrowserWindow({
    ...size, show: false, frame: false, transparent: true, hasShadow: false, focusable: !unseen, resizable: false,
    maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, title: 'Zap',
    ...(isMac ? { type: 'panel' } : {}),
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true },
  })
  if (unseen) win.setOpacity(0)
  win.setAlwaysOnTop(true, 'floating')
  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  // Clicks reach whatever is behind Zap until the pointer is on something Zap drew.
  win.setIgnoreMouseEvents(true, { forward: true })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  // Zap's own page needs no microphone, camera or screen.
  win.webContents.session.setPermissionRequestHandler((_, __, allow) => allow(false))
  // Closing the window, for example with a shortcut, only hides Zap. Quitting is in the menu.
  win.on('close', event => {
    if (quitting) return
    event.preventDefault()
    putAway = true
    settle()
  })
  win.once('ready-to-show', settle)
  place(home())
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

function listen() {
  ipcMain.handle('settings', visible)
  /** Web pages have a line to the main process of their own, and must not use this one. */
  const ours = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => event.sender === win.webContents || board.owns(event.sender)
  ipcMain.handle('talk', event => { if (ours(event)) return talks.view })
  ipcMain.on('talk-send', (event, message: unknown, wanted: unknown) => {
    const look = board.owns(event.sender) ? readLook(wanted) : undefined
    if (ours(event) && typeof message === 'string') void talks.send(message.slice(0, 8000), look && describeLook(look, board.state()))
  })
  ipcMain.on('talk-act', (event, what: TalkAct, id: unknown) => {
    if (!ours(event)) return
    if (what === 'stop') talks.stop()
    else if (what === 'new') talks.fresh()
    else if (what === 'resume') talks.resume()
    else if (what === 'undo') talks.undo()
    else if (what === 'open') talks.open(String(id))
    else if (what === 'remove') talks.remove(String(id))
  })
  /** The windows with words that were not sent yet. */
  const drafts = new Set<number>()
  ipcMain.on('talk-draft', ({ sender }, on: unknown) => {
    if (on !== true) return void drafts.delete(sender.id)
    drafts.add(sender.id)
    warm()
    sender.once('destroyed', () => drafts.delete(sender.id))
  })
  const rest = () => { if (!drafts.size) talks.rest() }
  setInterval(rest, 30_000)
  powerMonitor.on('resume', rest)
  ipcMain.on('decide', (_, decision: unknown) => decide?.(decision === 'always' || decision === 'once' ? decision : 'no'))
  ipcMain.on('choose', (_, name: BrainName) => { if (brainNames.includes(name)) choose(name) })
  // The same menu as in the menu bar, right where the user is looking.
  ipcMain.on('browser', () => void browser.start())
  ipcMain.on('link', (_, url: unknown) => {
    // Getting the program that Zap thinks with is not a job for Zap's own browser.
    if (url === 'https://openai.com/codex/') void shell.openExternal(url)
    else if (typeof url === 'string') void browser.visit(url)
  })
  ipcMain.on('news', () => { if (unseenRuns[0]) showRun(unseenRuns[0]) })
  ipcMain.on('automations', () => board.open())
  ipcMain.on('menu', () => {
    // Runs may have finished since it was built.
    buildMenu()
    menu.popup({ window: win })
  })
  ipcMain.on('solid', (_, solid: boolean) => win.setIgnoreMouseEvents(unseen || !solid, { forward: true }))
  ipcMain.on('opened', (_, open: boolean) => {
    isOpen = open
    if (!open && called) {
      called = false
      return settle()
    }
    place(home())
    // The user may have installed a program in the meantime.
    if (open) tell('settings', visible())
    if (open) warm()
    if (open && !unseen) win.focus()
    else win.blur()
  })

  let grip: { x: number; y: number } | undefined
  ipcMain.on('drag', (_, step: 'start' | 'move' | 'end') => {
    const pointer = screen.getCursorScreenPoint()
    const { x, y } = win.getBounds()
    if (step === 'start') grip = { x: pointer.x - x - size.width, y: pointer.y - y - size.height }
    else if (grip) place({ x: pointer.x - grip.x, y: pointer.y - grip.y })
    if (step === 'end' && grip) {
      grip = undefined
      const now = win.getBounds()
      saved.corner = { x: now.x + size.width, y: now.y + size.height }
      save(settingsFile(), saved)
    }
  })
  for (const change of ['display-removed', 'display-metrics-changed'] as const) {
    screen.on(change as 'display-removed', () => place(home()))
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', summon)
  let readyToQuit = false
  beforeUpdate(() => {
    quitting = true
    browser.leave()
  })
  app.on('before-quit', event => {
    quitting = true
    if (readyToQuit || !app.isReady()) return
    event.preventDefault()
    // Never let a slow save keep the app from quitting.
    const limit = new Promise(resolve => setTimeout(resolve, 1500))
    void Promise.race([browser.save(), limit]).finally(() => {
      readyToQuit = true
      app.quit()
    })
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    scheduler.stop()
    for (const name of brainNames) brains[name].shutDown(); globalShortcut.unregisterAll() })
  void app.whenReady().then(() => {
    if (isMac) app.dock?.hide()
    saved = load(settingsFile(), app.getPreferredSystemLanguages())
    const icon = nativeImage.createFromPath(trayIcon)
    icon.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(trayIconLarge).toPNG() })
    tray = new Tray(icon)
    createWindow()
    buildMenu()
    listen()
    scheduler.start()
    // Only the public copy has a newer one to download.
    if (isPublic && app.isPackaged) void updates.start()
    if (unseen && process.env.ZAP_PRACTICE_BOARD) board.open()
    powerMonitor.on('resume', () => void scheduler.tick())
    for (const change of ['on-ac', 'on-battery'] as const) powerMonitor.on(change as 'on-ac', keepAwake)
    keepAwake()
    // Another app may already use these keys. Clicking Zap and the menu still work then.
    if (!unseen) globalShortcut.register(openKeys, summon)
  })
}
