import type { DownloadItem } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, existsSync, mkdirSync, rmSync } from 'node:fs'
import { copyFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Question } from '../core/bridge'
import { canRun, numbered, safeName, siteMemory, sizeText, type Rule } from '../core/sites'
import type { Store } from './store'

export interface Saved {
  name: string
  site: string
  at: number
  size: number
  result: 'saved' | 'declined' | 'blocked' | 'failed' | 'uploaded'
  path?: string
  /** Zap was using the page when it started. */
  byZap: boolean
}

export interface Source {
  site: string
  rule: Rule
  /** Set for a mini-app that may change things: it never gets a lasting permission. */
  everyTime: boolean
  byZap: boolean
  /** A shared folder that the AI named for this one. */
  into?: { path: string; label: string }
}

interface Job { site: string; name: string; result?: Saved['result']; picked?: boolean; into?: string; settled: Promise<void>; late: Promise<unknown> }

export interface DownloadHost {
  /** A private folder where files wait until the user agrees. */
  waiting: string
  folder(): string
  askWhere(): boolean
  ask(question: Question, signal: AbortSignal): Promise<boolean>
  /** Lets the user pick where to save. Nothing when they cancel. */
  pickPlace(suggested: string): Promise<string | undefined>
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const waitingLimit = 5

/** Saves files from websites. Nothing reaches the user's folders before they, or their rule for the site, allow it. */
export class Downloads {
  private jobs: Job[] = []
  /** Questions come one at a time. */
  private line: Promise<unknown> = Promise.resolve()
  private queued = 0
  /** Sites the user just said no to, so that a page cannot keep asking. */
  private refused = new Map<string, number>()

  constructor(readonly kept: Store<Saved>, private host: DownloadHost) {}

  /** Has to decide right away whether the download may start at all. Returns false to stop it. */
  take(item: DownloadItem, from: Source): boolean {
    const name = safeName(item.getFilename())
    const blocked = from.rule === 'block' || this.queued >= waitingLimit || Date.now() < (this.refused.get(from.site) ?? 0)
    if (blocked) {
      this.note({ name, size: 0, result: 'blocked' }, from)
      if (from.byZap) this.jobs.push({ site: from.site, name, result: 'blocked', settled: Promise.resolve(), late: Promise.resolve() })
      return false
    }
    mkdirSync(this.host.waiting, { recursive: true, mode: 0o700 })
    const held = join(this.host.waiting, randomUUID())
    const over = new Promise<boolean>(resolve => item.once('done', (_, state) => resolve(state === 'completed')))
    item.setSavePath(held)
    item.pause()
    const job: Job = { site: from.site, name, into: from.into?.label, settled: Promise.resolve(), late: Promise.resolve() }
    const answer = this.decide(name, item.getTotalBytes(), from, over)
    job.settled = answer.then(() => {}, () => {})
    job.late = this.finish(item, held, over, answer, name, from.into?.path).then(async ({ result, path }) => {
      job.result = result
      job.picked = !!(await answer.catch(() => ''))
      this.note({ name: path ? path.split(/[\\/]/).pop()! : name, size: item.getReceivedBytes(), result, path }, from)
    })
    if (from.byZap) this.jobs.push(job)
    return true
  }

  /** Tells the AI how downloads it started ended. Waits for the user, and a while for the files. */
  async news(signal: AbortSignal, patience = 60_000): Promise<string> {
    const jobs = this.jobs.splice(0)
    if (!jobs.length) return ''
    const stopped = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    await Promise.race([Promise.all(jobs.map(job => job.settled)), stopped])
    await Promise.race([Promise.all(jobs.map(job => job.late)), stopped, sleep(patience)])
    const how = {
      saved: "was saved to the user's download folder. You cannot open it.", failed: 'could not be downloaded.', uploaded: '',
      declined: 'was not saved, because the user said no. Do not try another way.', blocked: 'was not saved, because downloads are blocked here. Do not try another way.',
    }
    return jobs.map(job => `Download: "${job.name}" ${job.result === 'saved' && job.into ? `was saved in "${job.into}".` : job.result === 'saved' && job.picked ? 'was saved where the user chose. You cannot open it.' : job.result ? how[job.result] : 'is still downloading.'}`).join('\n')
  }

  private async decide(name: string, size: number, from: Source, over: Promise<boolean>): Promise<string | undefined> {
    const work = this.line.then(async () => {
      if (Date.now() < (this.refused.get(from.site) ?? 0)) return
      if (from.rule === 'ask' || from.everyTime || canRun(name)) {
        // No longer worth asking once the download has failed.
        const gone = new AbortController()
        void over.then(done => { if (!done) gone.abort() })
        const agreed = await this.host.ask({
          doing: 'downloading', name: [name, sizeText(size)].filter(Boolean).join(' · '), host: from.into ? `${from.site} → ${from.into.label}` : from.site,
          // Only what Zap set off is part of the request. Any page can start a download by itself.
          act: from.byZap ? 'download' : undefined,
          remember: from.everyTime || canRun(name) || !from.site ? undefined : siteMemory('download', from.site),
        }, gone.signal)
        if (!agreed) {
          if (!gone.signal.aborted) this.refused.set(from.site, Date.now() + 10_000)
          return
        }
      }
      return this.host.askWhere() && !from.into ? this.host.pickPlace(join(this.host.folder(), name)) : ''
    })
    this.queued++
    this.line = work.catch(() => {}).finally(() => { this.queued-- })
    return work
  }

  /** `answer` is a place the user picked, '' for the usual folder, or nothing for no. */
  private async finish(item: DownloadItem, held: string, over: Promise<boolean>, answer: Promise<string | undefined>, name: string, into?: string): Promise<{ result: Saved['result']; path?: string }> {
    try {
      const place = await answer
      if (place === undefined) {
        const failed = item.getState() === 'interrupted'
        item.cancel()
        return { result: failed ? 'failed' : 'declined' }
      }
      if (item.isPaused()) item.resume()
      if (!(await over)) return { result: 'failed' }
      const path = place ? await put(held, place) : await putNew(held, into ?? this.host.folder(), name)
      // Copying would lose the mark, so it goes on the file in its final place.
      await markAsDownloaded(path).catch(error => console.error('Could not mark a download:', error))
      return { result: 'saved', path }
    } catch (error) {
      console.error('Could not save a download:', error)
      return { result: 'failed' }
    } finally {
      await rm(held, { force: true }).catch(() => {})
    }
  }

  private note(how: Pick<Saved, 'name' | 'size' | 'result' | 'path'>, { site, byZap }: Source) {
    this.kept.add({ ...how, site, byZap, at: Date.now() })
  }

  /** Removes what an earlier run left unfinished. */
  tidy() { rmSync(this.host.waiting, { recursive: true, force: true }) }
}

/** Lets macOS and Windows check the file before it is first opened, as with any other browser. */
async function markAsDownloaded(file: string) {
  if (process.platform === 'darwin') {
    const mark = `0083;${Math.floor(Date.now() / 1000).toString(16)};Zap;`
    await new Promise<void>((resolve, reject) => execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', mark, file], error => (error ? reject(error) : resolve())))
  } else if (process.platform === 'win32') await writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => { /* Not every drive can keep it. */ })
}

/** The save dialog has already asked about replacing a file. */
async function put(from: string, to: string) {
  await copyFile(from, to, constants.COPYFILE_FICLONE)
  return to
}

/** Never replaces a file that is already there. */
async function putNew(from: string, folder: string, name: string) {
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true })
  for (let count = 1; ; count++) {
    const to = join(folder, numbered(name, count))
    try {
      await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      return to
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || count > 500) throw error
    }
  }
}
