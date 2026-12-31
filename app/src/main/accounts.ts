import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AccountView } from '../core/board'
import type { PageElement } from '../core/guard'
import type { TextKey } from '../core/catalog'
import { siteOf } from '../core/sites'
import type { Browser } from './browser'

export interface Vault { ready(): boolean; lock(words: string): Buffer; open(data: Buffer): string }

export interface Account {
  id: string
  /** A website such as naver.com, or the bundle id of a Mac app. */
  service: string
  /** What tells two accounts for the same service apart, such as "work". */
  tag: string
  user: string
  /** Missing when the user signs in themselves. */
  password?: string
  /** The service did not accept it, so it is not tried again until the user changes it. */
  refused?: boolean
  /** The mini-apps that may use it. */
  apps: string[]
  /** May be used when the user asks Zap for something directly. */
  direct: boolean
  /** Other addresses of the service where the user let the password go in, such as nid.naver.com. */
  hosts?: string[]
  /** Latest first. */
  log: { what: string; ok: boolean; at: string }[]
}

/** What a mini-app's `signIn` is about: a website, or a Mac app written as app:its.bundle.id. */
export const serviceOf = (signIn: string) => (signIn.startsWith('app:') ? signIn.slice(4) : siteOf(signIn))
const isApp = (service: string) => /^[a-z]+\.[^.]+\..*[A-Z]/.test(service)

/** Reads what the user typed as a site. Whole registries such as co.kr would match everybody's sites. */
export function readSite(typed: string): string | undefined {
  const site = siteOf(/^https?:\/\//i.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`).toLowerCase()
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(site) || /^(co|or|ne|go|ac|re|pe|com|net|org)\.[a-z]{2}$/.test(site)) return
  return site
}
/** What an account is kept under. The id of an app stays as it is, for it only looks like a site and capitals count in it. */
export const readService = (typed: string) => (isApp(typed) ? typed : readSite(typed))
/** The service itself or something under it. Good enough to find an account, but not to hand out its password. */
export const covers = (service: string, host: string) => host === service || host.endsWith(`.${service}`)

/**
 * The user's sign-ins, one per account and not per mini-app. The file is locked with a key from the computer's own key store.
 * Neither an AI nor a mini-app's code ever gets to see a password.
 */
export class Accounts {
  constructor(private file: string, private vault: Vault) {}

  get list(): Account[] {
    let kept: unknown
    try { kept = JSON.parse(this.vault.open(readFileSync(this.file))) } catch { return [] }
    if (Array.isArray(kept)) return kept as Account[]
    // Before, every mini-app had an account of its own.
    return Object.entries(kept as Record<string, { site: string; user: string; password: string; refused?: boolean }>)
      .map(([app, { site, ...rest }]) => ({ id: `old-${app}`, service: site.replace(/^www\./, ''), tag: '', ...rest, apps: [app], direct: true, log: [] }))
  }

  private write(list: Account[]) {
    writeFileSync(this.file, this.vault.lock(JSON.stringify(list)), { mode: 0o600 })
  }

  private change(id: string, how: (account: Account) => Partial<Account>) {
    this.write(this.list.map(account => (account.id === id ? { ...account, ...how(account) } : account)))
  }

  /** Adds an account, or changes one. Without a new password the old one stays, unless the user name is another. */
  save(given: { id?: string; service: string; tag: string; user: string; password: string }, apps: string[] = []): TextKey {
    if (!this.vault.ready()) return 'kakaoNoVault'
    const service = readService(given.service), user = given.user.trim(), tag = given.tag.trim().slice(0, 30)
    if (!service) return 'accountSite'
    if (!user) return 'accountEmpty'
    const { list } = this, old = list.find(({ id }) => id === given.id)
    if (list.some(other => other !== old && other.service === service && other.user === user)) return 'accountTwice'
    const kept = old?.user === user && old.service === service ? old.password : undefined
    const free = apps.filter(app => !list.some(other => other !== old && other.service === service && other.apps.includes(app)))
    const next: Account = {
      id: old?.id ?? randomUUID().slice(0, 8), service, tag, user, password: given.password || kept,
      refused: given.password ? undefined : old?.refused, apps: old?.apps ?? free, direct: old?.direct ?? !isApp(service), hosts: old?.service === service ? old.hosts : undefined, log: old?.log ?? [],
    }
    this.write(old ? list.map(account => (account === old ? next : account)) : [...list, next])
    return 'accountSaved'
  }

  remove(id: string) { this.write(this.list.filter(account => account.id !== id)) }

  /** A mini-app uses one account of a service, so letting it use this one takes the others away. */
  grant(id: string, app: string, on: boolean) {
    const mine = this.list.find(account => account.id === id)
    if (!mine) return
    this.write(this.list.map(account => (account.service !== mine.service ? account
      : { ...account, apps: [...account.apps.filter(other => other !== app), ...(on && account.id === id ? [app] : [])] })))
  }

  allowDirect(id: string, direct: boolean) { this.change(id, () => ({ direct })) }

  /**
   * Whether the password may go into this exact address. Some services hand out addresses under their own to anybody,
   * so everything but the service's main address needs a yes from the user.
   */
  knows(account: Account, host: string) { return host === account.service || host === `www.${account.service}` || !!account.hosts?.includes(host) }

  allowHost(id: string, host: string) { this.change(id, ({ hosts = [] }) => ({ hosts: [...hosts.filter(other => other !== host), host].slice(-10) })) }

  used(id: string, what: string, ok: boolean, refused = false) {
    this.change(id, ({ log, ...account }) => ({ refused: refused || account.refused, log: [{ what, ok, at: new Date().toISOString() }, ...log].slice(0, 6) }))
  }

  forService(service: string) { return this.list.filter(account => covers(account.service, service)) }

  /** Accounts for the page in front, for requests the user makes directly. */
  forPage(address: string) {
    const host = siteOf(address)
    return host && address.startsWith('https:') ? this.list.filter(({ service, direct, password }) => direct && password && covers(service, host)) : []
  }

  /** For the window. Passwords stay out of it. */
  view(users: (service: string) => { app: string; title: string }[]): AccountView[] {
    return this.list.map(({ id, service, tag, user, password, refused, apps, direct, log }) => ({
      id, service, tag, user, saved: !!password, refused: !!refused, direct: isApp(service) ? undefined : direct,
      apps: users(service).map(({ app, title }) => ({ app, title, on: apps.includes(app) })), log,
    }))
  }
}

type Pages = Pick<Browser, 'open' | 'read' | 'type' | 'click' | 'wait' | 'check' | 'address' | 'inMainFrame'>
const passwords = <T extends PageElement>(elements: T[]) => elements.filter(({ kind, type, hidden }) => kind === 'field' && type === 'password' && !hidden)

/**
 * Signs in once, on `address` or on the page that is open, and only while the page is at exactly `host`. `accountRefused` means that the site said no, and it must not be tried again:
 * a wrong password never goes in twice, so nobody gets locked out.
 */
export async function signIn(browser: Pages, account: Pick<Account, 'user' | 'password'>, host: string, address: string | undefined, signal: AbortSignal): Promise<TextKey | 'ok'> {
  if (!account.password) return 'accountMissing'
  /** Anywhere else, such as after a redirect, the password stays where it is. */
  const there = () => { try { const page = new URL(browser.address); return page.protocol === 'https:' && page.host === host } catch { return false } }
  if (address) await browser.open(address)
  let page = await browser.read(0, false)
  for (let turn = 0; turn < 3 && !passwords(page.elements).length; turn++) {
    await browser.wait(1)
    page = await browser.read(0, false)
  }
  const [secret, ...others] = passwords(page.elements)
  if (!secret || others.length || !there() || !browser.inMainFrame(secret.ref)) return 'accountPage'
  if (await browser.check()) return 'accountCheck'
  const at = page.elements.indexOf(secret)
  const name = page.elements.slice(0, at).findLast(({ kind, type, search }) => kind === 'field' && !search && ['', 'text', 'email', 'tel'].includes(type ?? ''))
  const button = page.elements.slice(at).find(({ kind, name }) => kind === 'button' && /^(로그인|log ?in|sign ?in)$/i.test(name.trim()))
  if (!name || !button || !browser.inMainFrame(name.ref) || !browser.inMainFrame(button.ref)) return 'accountPage'
  if (!(await browser.type(name.ref, account.user, false))) return 'accountPage'
  if (signal.aborted || !there()) return 'accountPage'
  if (!(await browser.type(secret.ref, account.password, false))) return 'accountPage'
  if (signal.aborted || !there()) return 'accountPage'
  await browser.click(button.ref)
  for (let turn = 0; turn < 5; turn++) {
    await browser.wait(1.5)
    page = await browser.read(0, false).catch(() => page)
    // Many sites ask this only after the button. It says nothing about the password.
    if (await browser.check()) return 'accountCheck'
    if (!passwords(page.elements).length) return 'ok'
  }
  return 'accountRefused'
}
