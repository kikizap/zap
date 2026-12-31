import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Accounts, readService, readSite, serviceOf, signIn } from '../src/main/accounts'

const login = 'https://www.shop.example/login', secret = 'correct horse'
// Locked words must not be readable in the file.
const vault = { ready: () => true, lock: (words: string) => Buffer.from(Buffer.from(words).toString('hex')), open: (data: Buffer) => Buffer.from(data.toString(), 'hex').toString() }
const site = 'shop.example'
function start() {
  const file = join(mkdtempSync(join(tmpdir(), 'zap-accounts-')), 'accounts'), accounts = new Accounts(file, vault)
  const add = (more: Partial<{ service: string; tag: string; user: string; password: string }> = {}, apps = ['buy']) => accounts.save({ service: site, tag: '', user: 'me', password: secret, ...more }, apps)
  return { file, accounts, add }
}

function pages(how: { lands?: string; moves?: string; embedded?: boolean; check?: boolean; twoSecrets?: boolean; accepts?: string } = {}) {
  let address = '', inside = false
  const typed: string[] = [], clicks: number[] = []
  const field = (ref: number, name: string, type: string, kind = 'field') => ({ ref, kind, name, type, shown: true })
  const form = [field(1, '검색', 'text'), field(2, '아이디', 'text'), field(3, '비밀번호', 'password'), ...how.twoSecrets ? [field(4, '새 비밀번호', 'password')] : [], field(5, '로그인', 'button', 'button')]
  const browser = {
    get address() { return address },
    open: async (url: string) => { address = how.lands ?? url }, wait: async () => {}, check: async () => (how.check ? 'form' : undefined),
    read: async () => ({ elements: inside ? [] : form }), inMainFrame: (ref: number) => !(how.embedded && ref === 3),
    type: async (ref: number, text: string) => { typed.push(`${ref}:${text}`); if (how.moves) address = how.moves; return true },
    click: async (ref: number) => { clicks.push(ref); inside = typed.includes(`3:${how.accepts ?? secret}`); return true },
  }
  return { browser: browser as unknown as Parameters<typeof signIn>[0], typed, clicks }
}
const { signal } = new AbortController()

const mine = { user: 'me', password: secret }, host = 'www.shop.example'

describe('saved accounts', () => {
  it('keeps passwords locked and out of the window', () => {
    const { file, accounts, add } = start()
    expect(add({ user: 'mina.kim@mail.example' })).toBe('accountSaved')
    expect(readFileSync(file, 'utf8')).not.toContain(secret)
    const seen = JSON.stringify(accounts.view(() => [{ app: 'buy', title: 'Buy' }]))
    expect(seen).not.toContain(secret)
    expect(seen).toContain('mina.kim@mail.example')
    expect(seen).toContain('"on":true')
  })
  it('takes over the accounts from before', () => {
    const { file, accounts } = start()
    writeFileSync(file, vault.lock(JSON.stringify({ 'lotto-buy': { site: 'www.dhlottery.co.kr', user: 'me', password: secret } })))
    expect(accounts.list).toMatchObject([{ service: 'dhlottery.co.kr', user: 'me', password: secret, apps: ['lotto-buy'] }])
    accounts.used(accounts.list[0]!.id, 'Lotto', true)
    expect(accounts.list).toMatchObject([{ password: secret, log: [{ what: 'Lotto', ok: true }] }])
  })
  it('gives a mini-app one account of a service', () => {
    const { accounts, add } = start()
    add({ tag: 'home' })
    add({ tag: 'work', user: 'office' })
    const [home, work] = accounts.list
    expect([home!.apps, work!.apps]).toEqual([['buy'], []])
    accounts.grant(work!.id, 'buy', true)
    expect(accounts.list.map(({ apps }) => apps)).toEqual([[], ['buy']])
    accounts.grant(work!.id, 'buy', false)
    expect(accounts.list.map(({ apps }) => apps)).toEqual([[], []])
    expect(add({ user: 'office' })).toBe('accountTwice')
  })
  it('keeps the password when only the nickname changes, but not for another user or site', () => {
    const { accounts, add } = start()
    add()
    const { id } = accounts.list[0]!
    accounts.save({ id, service: site, tag: 'new', user: 'me', password: '' })
    expect(accounts.list).toMatchObject([{ tag: 'new', password: secret }])
    accounts.save({ id, service: 'evil.example', tag: '', user: 'me', password: '' })
    expect(accounts.list[0]!.password).toBeUndefined()
  })
  it('finds an account only for its own pages, and only if the user allows that', () => {
    const { accounts, add } = start()
    add()
    expect(accounts.forPage(login)).toHaveLength(1)
    for (const page of ['http://www.shop.example/', 'https://shop.example.evil.com/', 'https://myshop.example/', 'about:blank']) expect(accounts.forPage(page)).toEqual([])
    accounts.allowDirect(accounts.list[0]!.id, false)
    expect(accounts.forPage(login)).toEqual([])
  })
  it('needs a yes for every address but the main one', () => {
    const { accounts, add } = start()
    add()
    const { id } = accounts.list[0]!, knows = (host: string) => accounts.knows(accounts.list[0]!, host)
    expect(['shop.example', 'www.shop.example', 'login.shop.example', 'someone.shop.example'].map(knows)).toEqual([true, true, false, false])
    accounts.allowHost(id, 'login.shop.example')
    expect(['login.shop.example', 'someone.shop.example'].map(knows)).toEqual([true, false])
    accounts.save({ id, service: 'other.example', tag: '', user: 'me', password: 'x' })
    expect(accounts.knows(accounts.list[0]!, 'login.shop.example')).toBe(false)
  })
  it.each([['naver.com', 'naver.com'], ['https://www.Naver.com/login', 'naver.com'], ['co.kr', undefined], ['naver', undefined], ['', undefined], ['127.0.0.1', undefined]])('reads the site %j', (typed, wanted) => expect(readSite(typed)).toBe(wanted))
})

describe('signing in', () => {
  it('fills in the form', async () => {
    const page = pages()
    expect(await signIn(page.browser, mine, host, login, signal)).toBe('ok')
    expect(page.typed).toEqual(['2:me', `3:${secret}`])
    expect(page.clicks).toEqual([5])
  })
  it('says that a wrong password was refused, after one try', async () => {
    const page = pages()
    expect(await signIn(page.browser, { ...mine, password: 'wrong' }, host, login, signal)).toBe('accountRefused')
    expect(page.clicks).toHaveLength(1)
  })
  it('stays refused until there is a new password', () => {
    const { accounts, add } = start()
    add()
    const { id } = accounts.list[0]!
    accounts.used(id, 'Buy', false, true)
    accounts.save({ id, service: site, tag: 'x', user: 'me', password: '' })
    expect(accounts.list[0]!.refused).toBe(true)
    accounts.save({ id, service: site, tag: 'x', user: 'me', password: 'new' })
    expect(accounts.list[0]!.refused).toBeFalsy()
  })
  it.each([
    ['an address somebody else may have under the same service', { lands: 'https://someone.shop.example/login' }, 'accountPage'],
    ['a redirect to another site', { lands: 'https://evil.example/login' }, 'accountPage'], ['a page without encryption', { lands: 'http://www.shop.example/login' }, 'accountPage'],
    ['a page that moves on halfway', { moves: 'https://evil.example/' }, 'accountPage'], ['a password field of someone else inside the page', { embedded: true }, 'accountPage'],
    ['a form for a new password', { twoSecrets: true }, 'accountPage'], ['a human check', { check: true }, 'accountCheck'],
  ])('never types the password into %s', async (_, how, result) => {
    const page = pages(how)
    expect(await signIn(page.browser, mine, host, login, signal)).toBe(result)
    expect(page.typed.join()).not.toContain(secret)
  })
  it('needs a password', async () => expect(await signIn(pages().browser, { user: 'me' }, host, login, signal)).toBe('accountMissing'))
})
it('finds the mini-app for an account of a Mac app', () => {
  expect(readService('com.kakao.KakaoTalkMac')).toBe(serviceOf('app:com.kakao.KakaoTalkMac'))
  expect(readService('https://www.Naver.com/login')).toBe('naver.com')
})
