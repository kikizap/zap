import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { Vault } from './signIns'

/** A list kept encrypted on this computer. Without encryption it lasts only until Zap quits. */
export class Store<Item> {
  private items?: Item[]
  private timer?: NodeJS.Timeout

  constructor(private file: string, private vault: Vault, private fits: (item: Item) => boolean, private limit: number) {}

  /** Newest first. */
  get list(): readonly Item[] { return (this.items ??= this.load()) }

  set(items: Item[]) {
    this.items = items.slice(0, this.limit)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.save(), 1500)
  }

  add(item: Item) { this.set([item, ...this.list]) }

  save() {
    if (!this.timer) return
    clearTimeout(this.timer)
    this.timer = undefined
    try {
      if (this.vault.ready()) writeFileSync(this.file, this.vault.lock(JSON.stringify(this.items)), { mode: 0o600 })
    } catch (error) { console.error('Could not save a list:', error) }
  }

  clear() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.items = []
    rmSync(this.file, { force: true })
  }

  private load(): Item[] {
    try {
      const kept: unknown = JSON.parse(this.vault.open(readFileSync(this.file)))
      return Array.isArray(kept) ? kept.filter(item => item && typeof item === 'object' && this.fits(item)).slice(0, this.limit) : []
    } catch { return [] /* First launch, or no longer readable. */ }
  }
}
