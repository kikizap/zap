import type { DownloadItem } from 'electron'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { cleanFolders, folderMemory, labels, mayShare, readFolderMemory } from '../src/core/folders'
import { SharedFiles } from '../src/main/sharedFiles'
import { matching, plainAddress, withVisit, without, fresh, type Visit } from '../src/core/library'
import { canRun, cleanRules, numbered, readSiteMemory, ruleFor, safeName, siteMemory, siteOf, withRule, type Rule } from '../src/core/sites'
import { BrowserSettings } from '../src/main/browserSettings'
import { Downloads, type Saved } from '../src/main/downloads'
import { Store } from '../src/main/store'

const temp = () => mkdtempSync(join(tmpdir(), 'zap-'))
const vault = { ready: () => true, lock: (text: string) => Buffer.from(Buffer.from(text).map(byte => byte ^ 90)), open: (data: Buffer) => Buffer.from(data.map(byte => byte ^ 90)).toString() }

describe('site rules', () => {
  it('starts with the usual rules', () => {
    expect((['view', 'download', 'upload'] as const).map(thing => ruleFor({}, 'a.example', thing))).toEqual(['allow', 'ask', 'ask'])
    expect(siteOf('https://www.a.example/x')).toBe('a.example')
    expect(siteOf('file:///etc/passwd')).toBe('')
  })
  it('covers subdomains with limits, but never with permission', () => {
    const rules = withRule(withRule({}, 'a.example', 'view', 'block'), 'a.example', 'download', 'allow')
    expect(ruleFor(rules, 'm.a.example', 'view')).toBe('block')
    expect(ruleFor(rules, 'a.example', 'download')).toBe('allow')
    expect(ruleFor(rules, 'm.a.example', 'download')).toBe('ask')
    expect(ruleFor(rules, 'nota.example', 'view')).toBe('allow')
    expect(ruleFor(withRule(rules, 'm.a.example', 'view', 'allow'), 'm.a.example', 'view')).toBe('allow')
  })
  it('never allows uploads without asking, not even from a changed file', () => {
    expect(withRule({}, 'a.example', 'upload', 'allow')).toEqual({})
    expect(cleanRules({ 'a.example': { upload: 'allow', view: 'block', other: 'allow' }, 'https://b': { view: 'block' }, c: 3 })).toEqual({ 'a.example': { view: 'block' } })
    expect(cleanRules(null)).toEqual({})
  })
  it('forgets settings that are back to the usual', () => {
    expect(withRule(withRule({}, 'a.example', 'view', 'block'), 'a.example', 'view', 'allow')).toEqual({})
  })
  it('keeps settings and takes back only what was allowed', () => {
    const file = join(temp(), 'browser.json'), settings = new BrowserSettings(file)
    expect([settings.trust(siteMemory('download', 'a.example')), settings.trust('click a.example/ button OK')]).toEqual([true, false])
    settings.setRule('b.example', 'view', 'block')
    const again = new BrowserSettings(file)
    expect([again.rule('a.example', 'download'), again.trusts]).toEqual(['allow', true])
    again.distrust()
    expect([again.rule('a.example', 'download'), again.rule('b.example', 'view'), again.trusts]).toEqual(['ask', 'block', false])
    expect(readSiteMemory('site view a.example extra')).toBeUndefined()
  })
})

it.each([
  ['../../etc/passwd', 'passwd'], ['.zshrc', 'zshrc'], ['a\u202Efdp.exe', 'afdp.exe'], ['C:\\x\\a.txt', 'a.txt'], ['', 'download'], ['...', 'download'], ['con.txt', 'download-con.txt'], ['보고서.pdf', '보고서.pdf'],
])('names %j as %j', (given, name) => expect(safeName(given)).toBe(name))
it('shortens long names but keeps the ending', () => expect(safeName(`${'a'.repeat(300)}.pdf`)).toMatch(/^a{116}\.pdf$/))
it('numbers names and knows programs', () => {
  expect([numbered('a.pdf', 1), numbered('a.pdf', 2), numbered('a.tar.gz', 3), numbered('a', 2)]).toEqual(['a.pdf', 'a (2).pdf', 'a (3).tar.gz', 'a (2)'])
  expect([canRun('a.dmg'), canRun('A.EXE'), canRun('a.pdf')]).toEqual([true, true, false])
})

describe('downloads', () => {
  function setUp(answer: boolean | (() => Promise<boolean>), place?: string | null) {
    const base = temp(), folder = temp()
    const ask = vi.fn(async (_question: object, _signal: AbortSignal) => (typeof answer === 'function' ? answer() : answer))
    const kept = new Store<Saved>(join(base, 'downloads'), vault, () => true, 50)
    const downloads = new Downloads(kept, { waiting: join(base, 'waiting'), folder: () => folder, askWhere: () => place !== undefined, ask, pickPlace: async () => place ?? undefined })
    const start = (name = 'a.pdf', change: { rule?: Rule; everyTime?: boolean; byZap?: boolean; site?: string } = {}, state = 'completed') => {
      const bus = new EventEmitter()
      const item = Object.assign(bus, {
        held: '', getFilename: () => name, getTotalBytes: () => 2048, getReceivedBytes: () => 5, setSavePath(path: string) { this.held = path }, paused: false,
        pause() { this.paused = true }, isPaused() { return this.paused }, getState: () => 'progressing', cancel: vi.fn(() => { bus.emit('done', {}, 'cancelled') }),
        resume() { this.paused = false; if (state === 'completed') writeFileSync(this.held, 'hello'); setTimeout(() => bus.emit('done', {}, state)) },
      })
      return { item, taken: downloads.take(item as unknown as DownloadItem, { site: 'a.example', rule: 'ask', everyTime: false, byZap: true, ...change }) }
    }
    return { base, folder, ask, kept, downloads, start, news: () => downloads.news(new AbortController().signal) }
  }

  it('saves after a yes, never over another file, and leaves nothing behind', async () => {
    const { base, folder, ask, downloads, start, news, kept } = setUp(true)
    writeFileSync(join(folder, 'a.pdf'), 'mine')
    expect(start().taken).toBe(true)
    expect(await news()).toContain('was saved')
    expect([readFileSync(join(folder, 'a.pdf'), 'utf8'), readFileSync(join(folder, 'a (2).pdf'), 'utf8')]).toEqual(['mine', 'hello'])
    expect(readdirSync(join(base, 'waiting'))).toEqual([])
    if (process.platform === 'darwin') expect(execFileSync('/usr/bin/xattr', [join(folder, 'a (2).pdf')]).toString()).toContain('com.apple.quarantine')
    expect(ask.mock.calls[0]![0]).toEqual({ doing: 'downloading', name: 'a.pdf · 2.0 KB', host: 'a.example', remember: 'site download a.example', act: 'download' })
    expect(kept.list[0]).toMatchObject({ name: 'a (2).pdf', result: 'saved', byZap: true })
    kept.save()
    expect(readFileSync(join(base, 'downloads'), 'latin1')).not.toContain('a.example')
    downloads.tidy()
    expect(existsSync(join(base, 'waiting'))).toBe(false)
  })
  it('keeps nothing after a no, and does not let the page ask again right away', async () => {
    const { base, folder, ask, start, news } = setUp(false)
    const { item } = start()
    expect(await news()).toContain('said no')
    expect([item.cancel.mock.calls.length, readdirSync(folder), readdirSync(join(base, 'waiting'))]).toEqual([1, [], []])
    expect(start('b.pdf').taken).toBe(false)
    expect(ask).toHaveBeenCalledTimes(1)
  })
  it('does not ask where downloads are allowed, except for programs and mini-apps', async () => {
    const { ask, start, news } = setUp(true)
    start('a.pdf', { rule: 'allow' })
    await news()
    expect(ask).not.toHaveBeenCalled()
    start('a.dmg', { rule: 'allow' })
    start('b.pdf', { rule: 'allow', everyTime: true })
    await news()
    expect(ask.mock.calls.map(([question]) => (question as { remember?: string }).remember)).toEqual([undefined, undefined])
  })
  it('stops blocked downloads and tells the AI', async () => {
    const { start, news, ask } = setUp(true)
    expect(start('a.pdf', { rule: 'block' }).taken).toBe(false)
    expect(await news()).toContain('blocked')
    expect(ask).not.toHaveBeenCalled()
  })
  it('keeps the user\'s own downloads from the AI', async () => {
    const { start, news, kept } = setUp(true)
    start('secret.pdf', { byZap: false })
    expect(await news()).toBe('')
    await vi.waitFor(() => expect(kept.list[0]?.result).toBe('saved'))
  })
  it('saves where the user picks, or not at all', async () => {
    const place = join(temp(), 'picked.pdf'), picked = setUp(true, place)
    picked.start()
    expect(await picked.news()).toContain('where the user chose')
    expect(readFileSync(place, 'utf8')).toBe('hello')
    const none = setUp(true, null)
    none.start()
    expect(await none.news()).toContain('said no')
  })
  it('reports a failed download, and stops waiting when the user stops Zap', async () => {
    const failed = setUp(true)
    failed.start('a.pdf', {}, 'interrupted')
    expect(await failed.news()).toContain('could not')
    const slow = setUp(() => new Promise(() => {})), stop = new AbortController()
    slow.start()
    setTimeout(() => stop.abort(), 20)
    expect(await slow.downloads.news(stop.signal)).toContain('still')
  })
})

describe('history', () => {
  const now = Date.now(), hour = 3_600_000
  const visit = (url: string, at = now, change: Partial<Visit> = {}): Visit => ({ url, title: '', at, byZap: false, ...change })
  it('moves a reloaded page up instead of adding it again', () => {
    const once = withVisit([], visit('https://a.example/', now, { title: 'A' }))
    expect(withVisit(once, visit('https://a.example/', now + 5, { byZap: true }))).toEqual([visit('https://a.example/', now + 5, { title: 'A' })])
    expect(withVisit(once, visit('https://b.example/'))).toHaveLength(2)
  })
  it('finds pages by every word, in the title or a readable address', () => {
    const pages = [visit('https://a.example/%EC%BB%A4%ED%94%BC', now, { title: 'Menu' }), visit('https://b.example/', now, { title: '커피 원두' })]
    expect(matching(pages, '커피')).toHaveLength(2)
    expect(matching(pages, '커피 menu')).toEqual([pages[0]])
    expect([matching(pages, '원두 coffee', true), matching(pages, '', true)].map(found => found.length)).toEqual([1, 2])
  })
  it('clears a span and forgets old pages', () => {
    const pages = [visit('a', now - 60_000), visit('b', now - 5 * hour), visit('c', now - 50 * hour)]
    expect([without(pages, 'hour'), without(pages, 'day'), without(pages, 'all')].map(left => left.map(({ url }) => url))).toEqual([['b', 'c'], ['c'], []])
    expect([fresh(visit('a')), fresh(visit('a', now - 91 * 24 * hour))]).toEqual([true, false])
  })
  it('keeps keys out of addresses for an AI', () => {
    expect(plainAddress('https://a.example/x?q=tea&access_token=1&v=aaaaaaaaaaaaaaaaaaaaaaaaaaaa#id_token=2')).toBe('https://a.example/x?q=tea')
  })
  it('keeps lists encrypted between runs', () => {
    const file = join(temp(), 'history'), first = new Store<Visit>(file, vault, visit => fresh(visit), 2)
    for (const url of ['a', 'b', 'c']) first.add(visit(url))
    first.save()
    expect(new Store<Visit>(file, vault, visit => fresh(visit), 2).list.map(({ url }) => url)).toEqual(['c', 'b'])
    first.clear()
    expect(existsSync(file)).toBe(false)
  })
})

describe('shared folders', () => {
  const home = '/Users/me'
  it.each([
    ['/Users/me/Documents/Work', true], ['/Users/me/Desktop', true], ['/Volumes/Disk/Work', true], ['/Users/me', false], ['/USERS/ME', false], ['/Users', false], ['/', false],
    ['/Users/me/Library/Mail', false], ['/Users/me/.ssh', false], ['/Users/me/Work/.secret', false], ['/etc', false], ['/private/var/db', false], ['/Applications', false],
  ])('sharing %s → %s', (path, may) => expect(mayShare(path, home)).toBe(may))
  it('does the same on Windows', () => {
    expect(['C:\\Users\\me\\Work', 'C:\\Users\\me', 'C:\\', 'C:\\Windows\\System32', 'C:\\Users\\me\\AppData\\Local', 'D:\\Work'].map(path => mayShare(path, 'C:\\Users\\me'))).toEqual([true, false, false, false, false, true])
  })
  it('ignores folders in a changed file that could not have been chosen', () => {
    expect(cleanFolders([{ path: '/Users/me/Work', sites: ['a.example', 'https://b', 3] }, { path: '/Users/me' }, { path: 'Work' }, null, 'x'], home)).toEqual([{ path: '/Users/me/Work', sites: ['a.example'] }])
    expect(labels([{ path: '/a/Work' }, { path: '/b/Work' }])).toEqual(['Work', 'Work (2)'])
  })
  it('remembers one folder for one site, and takes it back', () => {
    const settings = new BrowserSettings(join(temp(), 'browser.json')), path = '/Users/me/내 업무'
    settings.folders = [{ path, sites: [] }, { path: '/Users/me/Private', sites: [] }]
    expect(readFolderMemory(folderMemory(path, 'a.example'))).toEqual({ site: 'a.example', path })
    expect(settings.trust(folderMemory(path, 'a.example'))).toBe(true)
    expect([settings.mayUpload(path, 'a.example'), settings.mayUpload(path, 'm.a.example'), settings.mayUpload(path, ''), settings.mayUpload('/Users/me/Private', 'a.example')]).toEqual([true, false, false, false])
    settings.distrust()
    expect([settings.mayUpload(path, 'a.example'), settings.folders.length]).toEqual([false, 2])
  })
  it('notices once that the user would rather point to a folder', () => {
    const settings = new BrowserSettings(join(temp(), 'browser.json'))
    expect([settings.folderWanted(), settings.trust('pick folder'), settings.folderWanted(), settings.folderWanted(), settings.trusts]).toEqual([false, true, true, false, false])
  })
  it('lists and finds only real files inside, whatever the name says', () => {
    const root = join(temp(), '업무'), outside = join(temp(), 'secret.txt')
    mkdirSync(join(root, '2026', '계약'), { recursive: true })
    writeFileSync(outside, 'secret')
    for (const name of ['이력서.pdf', '.hidden', '2026/a.txt', '2026/계약/b.txt']) writeFileSync(join(root, name), 'x')
    utimesSync(join(root, '이력서.pdf'), 2e9, 2e9)
    symlinkSync(outside, join(root, 'link.txt'))
    symlinkSync(join(outside, '..'), join(root, 'out'))
    linkSync(outside, join(root, 'hard.txt'))
    const files = new SharedFiles(() => [{ path: root, sites: [] }])
    expect(files.list().map(({ id }) => id).sort()).toEqual(['업무/2026/a.txt', '업무/2026/계약/b.txt', '업무/이력서.pdf'])
    expect([files.list()[0]!.id, files.list('계약').length]).toEqual(['업무/이력서.pdf', 1])
    // The other way of writing Hangul, which macOS uses too.
    expect(files.find('업무/이력서.pdf'.normalize('NFD'))?.path).toBe(join(root, '이력서.pdf'))
    for (const id of ['업무/link.txt', '업무/hard.txt', '업무/out/secret.txt', '업무/../secret.txt', outside, '이력서.pdf', '']) expect(files.find(id)).toBeUndefined()
    expect([files.place('업무')?.path, files.place('업무/2026/계약/')?.path]).toEqual([root, join(root, '2026', '계약')])
    for (const name of ['업무/..', '업무/out', '업무/없음', '업무/이력서.pdf', '/', '다른', '업무/2026/../..']) expect(files.place(name)).toBeUndefined()
  })
})
