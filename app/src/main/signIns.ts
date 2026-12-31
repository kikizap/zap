import type { Cookie, Cookies, CookiesSetDetails } from 'electron'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'

/** Encryption by the operating system. Nothing is saved when it is not available. */
export interface Vault { ready(): boolean; lock(text: string): Buffer; open(data: Buffer): string }

export function toSet(cookie: Cookie): CookiesSetDetails {
  const host = (cookie.domain ?? '').replace(/^\./, '')
  return {
    url: `http${cookie.secure ? 's' : ''}://${host}${cookie.path ?? '/'}`,
    name: cookie.name, value: cookie.value, path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite,
    // A cookie for one exact host has to be set without a domain.
    ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
  }
}

/**
 * Keeps the user signed in after Zap quits. Ordinary cookies already stay in the browser's own store.
 * This adds the ones a site drops when the browser closes. A site can still end a sign-in on its side.
 */
export class SignIns {
  private timer?: NodeJS.Timeout
  private restored?: Promise<void>
  private ready = false

  constructor(private file: string, private vault: Vault, private cookies: () => Cookies) {}

  /** Has to finish before the first page loads. */
  restore(): Promise<void> {
    this.restored ??= this.load().finally(() => {
      this.ready = true
      this.cookies().on('changed', (_, cookie) => {
        if (!cookie.session) return
        clearTimeout(this.timer)
        this.timer = setTimeout(() => void this.save(), 1500)
      })
    })
    return this.restored
  }

  async save() {
    // Saving before restoring would replace the kept sign-ins with nothing.
    if (!this.ready) return
    clearTimeout(this.timer)
    try {
      const kept = (await this.cookies().get({ session: true })).filter(cookie => cookie.session)
      if (this.vault.ready()) writeFileSync(this.file, this.vault.lock(JSON.stringify(kept)), { mode: 0o600 })
      await this.cookies().flushStore()
    } catch (error) {
      console.error('Could not save sign-ins:', error)
    }
  }

  forget() {
    clearTimeout(this.timer)
    rmSync(this.file, { force: true })
  }

  private async load() {
    let kept: Cookie[] = []
    try { kept = JSON.parse(this.vault.open(readFileSync(this.file))) } catch { return /* First launch, or no longer readable. */ }
    // One cookie a site no longer accepts must not stop the others.
    await Promise.all(kept.map(cookie => this.cookies().set(toSet(cookie)).catch(() => {})))
  }
}
