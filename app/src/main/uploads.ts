import type { WebContents } from 'electron'
import { basename } from 'node:path'
import { folderChoice, folderMemory, type SharedFile } from '../core/folders'
import type { Question } from '../core/bridge'
import { siteOf, type Rule } from '../core/sites'

export interface UploadHost {
  ask(question: Question, signal: AbortSignal): Promise<boolean>
  /** The computer's own file window. Only the user can use it. */
  pickFiles(site: string, many: boolean): Promise<string[]>
  rule(site: string): Rule
  /** The user lets this site have files from this folder without a question. */
  allowed(folder: string, site: string): boolean
  /** Looks a file up again, right before it is used. */
  again(id: string): SharedFile | undefined
  uploaded(names: string[], site: string): void
  /** The folders the user shared, when the AI has not been reminded of them during this request. */
  remind(): string[]
  /** Whether this page may get files from shared folders at all. */
  mayShare(): boolean
  folderWanted(): boolean
  /** Lets the user pick a folder to share. Its name, or nothing. */
  shareFolder(): Promise<string | undefined>
}

interface Watch { page: WebContents; timer?: NodeJS.Timeout; end(): void }

/**
 * Catches the file window that a page opens because of Zap's own clicks and keys, so that Zap can ask first.
 * Only the user picks files, and an AI never gets to name one. This uses the browser's own debugging connection,
 * for this and for input to embedded frames, only while Zap acts. The user's own clicks open the computer's usual window.
 */
export class Uploads {
  private watch?: Watch
  private work?: { stop: AbortController; result: Promise<string> }

  constructor(private host: UploadHost) {}

  /** Call before acting. Stays on for as long as a page may still react to the action. */
  async start(page: WebContents, readOnly: boolean): Promise<boolean> {
    if (this.watch?.page === page) {
      this.keep()
      return true
    }
    this.watch?.end()
    const tool = page.debugger
    if (tool.isAttached()) return false
    const prepare = async (session?: string) => {
      await tool.sendCommand('Page.enable', {}, session)
      await tool.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }, session)
      // Frames from other sites live in processes of their own.
      await tool.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, session)
    }
    const receive = (_: unknown, method: string, params: any, session?: string) => {
      if (method === 'Target.attachedToTarget') {
        if (params.targetInfo?.type === 'iframe') void prepare(params.sessionId).catch(() => {})
      } else if (method === 'Page.fileChooserOpened' && params.backendNodeId && !this.work) this.begin(watch, params, session || undefined, readOnly)
    }
    const watch: Watch = { page, end: () => {
      clearTimeout(watch.timer)
      tool.removeListener('message', receive)
      if (this.watch === watch) this.watch = undefined
      try { if (!page.isDestroyed() && tool.isAttached()) tool.detach() } catch { /* Already gone. */ }
    } }
    try {
      tool.attach('1.3')
      tool.on('message', receive)
      this.watch = watch
      await prepare()
      // Frames report themselves right after this.
      await new Promise(resolve => setTimeout(resolve, 60))
      this.keep()
      return true
    } catch {
      watch.end()
      return false
    }
  }

  /** Lets go of the page, so that the user's own clicks work as usual. */
  release() { if (!this.busy) this.watch?.end() }

  /** Sends a click or key to the page. The only other thing this connection is used for. */
  async input(page: WebContents, event: { method: 'Input.dispatchMouseEvent' | 'Input.dispatchKeyEvent' | 'Input.insertText'; params: object }): Promise<boolean> {
    if (this.watch?.page !== page) return false
    try {
      // The answer only comes once the page has handled the event, which can take as long as the page likes.
      await Promise.race([page.debugger.sendCommand(event.method, event.params), new Promise(resolve => setTimeout(resolve, 1000))])
      return true
    } catch { return false }
  }

  /** Tells the AI what came of a request for files, after the user has decided. */
  async news(signal: AbortSignal): Promise<string> {
    const { work } = this
    if (!work) {
      const unused = this.offered
      this.offered = undefined
      return unused ? 'Upload: the page did not ask for a file, so nothing was uploaded. Look for the button that chooses a file.' : ''
    }
    const stop = () => work.stop.abort()
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    try { return await work.result } finally {
      signal.removeEventListener('abort', stop)
      if (this.work === work) this.work = undefined
    }
  }

  private keep() {
    const { watch } = this
    if (!watch) return
    clearTimeout(watch.timer)
    // A page can open a file window for about five seconds after a click.
    watch.timer = setTimeout(() => (this.busy ? this.keep() : watch.end()), 6000)
  }

  private busy = false
  /** Files from the user's shared folders that go to the next file window. */
  private offered?: SharedFile[]
  offer(files?: SharedFile[]) { this.offered = files }

  private begin(watch: Watch, params: any, session: string | undefined, readOnly: boolean) {
    const stop = new AbortController()
    this.busy = true
    const result = this.handle(watch, params, session, readOnly, stop.signal).catch(() => 'Upload: it did not work.').finally(() => { this.busy = false })
    const work = (this.work = { stop, result })
    // Nobody may come for the answer, and the next request must still get through.
    void result.then(() => setTimeout(() => { if (this.work === work) this.work = undefined }, 10_000))
  }

  private async handle(watch: Watch, params: any, session: string | undefined, readOnly: boolean, signal: AbortSignal): Promise<string> {
    if (readOnly) return 'Upload: this mini-app may only read. It cannot upload files.'
    const { page } = watch, address = page.getURL()
    const top = siteOf(address), part = siteOf(await this.addressOf(page, params.frameId, session))
    if ([top, part].some(site => site && this.host.rule(site) === 'block')) return 'Upload: the user does not let Zap upload files to this site. Do not try another way.'
    const files = this.offered
    this.offered = undefined
    if (files?.length) return this.send(watch, params, session, files, part || top, part && part !== top ? `${top} → ${part}` : top, address, signal)
    // Picking a file is work for the user, so the shared folders come first.
    const shared = this.host.remind()
    if (shared.length) return `Upload: the page wants a file, and the user has not been asked yet. They shared these folders so that you can find files yourself: ${shared.join(', ')}. Look with browser_files, then use browser_upload on the same button. Only if the file is not there, or the user wants to pick it, use browser_click on it again.`
    const agreed = await this.host.ask({ doing: 'uploading', name: part || top, host: part && part !== top ? `${top} → ${part}` : '', remember: this.host.mayShare() ? folderChoice : undefined }, signal)
    if (signal.aborted) return 'Upload: stopped.'
    if (!agreed) return 'Upload: the user said no. Do not try another way.'
    if (this.host.folderWanted()) {
      const folder = await this.host.shareFolder()
      return folder
        ? `Upload: nothing yet. The user has just shared the folder "${folder}" so that you can find the file yourself. Look with browser_files, then use browser_upload on the same button.`
        : 'Upload: the user picked no folder, so nothing was uploaded.'
    }
    const picked = await this.host.pickFiles(part || top, params.mode === 'selectMultiple')
    if (signal.aborted) return 'Upload: stopped.'
    if (!picked.length) return 'Upload: the user picked no file.'
    if (page.isDestroyed() || page.getURL() !== address) return 'Upload: the page changed before the user had picked a file, so nothing was uploaded.'
    if (!(await this.give(watch, params, session, picked))) return 'Upload: the page no longer wanted the file, so nothing was uploaded.'
    this.host.uploaded(picked.map(file => basename(file)), part || top)
    return `Upload: the user picked ${picked.map(file => `"${basename(file)}"`).join(', ')} and the page has it now. Some pages still need a button to be pressed to send it.`
  }

  /** Uploads files the AI chose from the shared folders. The first time a site gets something from a folder, the user is asked. */
  private async send(watch: Watch, params: any, session: string | undefined, files: SharedFile[], site: string, shown: string, address: string, signal: AbortSignal): Promise<string> {
    if (files.length > 1 && params.mode !== 'selectMultiple') return 'Upload: the page takes one file at a time, so nothing was uploaded.'
    const folders = [...new Set(files.map(file => file.folder))], known = folders.every(folder => this.host.allowed(folder, site))
    if (!known) {
      const agreed = await this.host.ask({
        doing: 'sharing', name: files.map(file => file.id).join(', '), host: shown, remember: folders.length === 1 && site ? folderMemory(folders[0]!, site) : undefined,
        folder: files[0]!.id.split('/')[0], site, act: 'files',
      }, signal)
      if (signal.aborted) return 'Upload: stopped.'
      if (!agreed) return 'Upload: the user said no. Do not try another way.'
    }
    const now = files.map(file => this.host.again(file.id))
    if (now.some((file, index) => !file || file.path !== files[index]!.path)) return 'Upload: a file is no longer there, so nothing was uploaded.'
    if (watch.page.isDestroyed() || watch.page.getURL() !== address) return 'Upload: the page changed in the meantime, so nothing was uploaded.'
    if (!(await this.give(watch, params, session, files.map(file => file.path)))) return 'Upload: the page no longer wanted the file, so nothing was uploaded.'
    this.host.uploaded(files.map(file => file.name), site)
    return `Upload: ${files.map(file => `"${file.id}"`).join(', ')} went to the page${known ? ', without a question because the user always allows this folder on this site. Tell the user which file it was' : ''}. Some pages still need a button to be pressed to send it.`
  }

  private async give(watch: Watch, params: any, session: string | undefined, files: string[]) {
    try {
      await watch.page.debugger.sendCommand('DOM.setFileInputFiles', { files, backendNodeId: params.backendNodeId }, session)
      return true
    } catch { return false }
  }

  private async addressOf(page: WebContents, frame: string, session?: string): Promise<string> {
    try {
      const { frameTree } = await page.debugger.sendCommand('Page.getFrameTree', {}, session)
      const find = (tree: any): string | undefined => tree.frame.id === frame ? tree.frame.url : (tree.childFrames ?? []).map(find).find(Boolean)
      return find(frameTree) || page.getURL()
    } catch { return page.getURL() }
  }
}
