/** Counts only the time in which nothing is being waited for, up to a limit. `most` holds however much waiting there is. */
export class Stopwatch {
  private left: number
  private since = 0
  private waiting = 0
  private own?: ReturnType<typeof setTimeout>
  private total: ReturnType<typeof setTimeout>

  constructor(limit: number, most: number, private over: () => void) {
    this.left = limit
    this.total = setTimeout(() => this.finish(), most)
    this.go()
  }

  /** Stands still until the work is done. Several can overlap. */
  async during<T>(work: () => Promise<T>): Promise<T> {
    if (!this.waiting++) {
      clearTimeout(this.own)
      this.left -= Date.now() - this.since
    }
    try { return await work() } finally { if (!--this.waiting) this.go() }
  }

  stop() {
    clearTimeout(this.own)
    clearTimeout(this.total)
    this.go = () => {}
  }

  private go = () => {
    this.since = Date.now()
    this.own = setTimeout(() => this.finish(), Math.max(0, this.left))
  }

  private finish() {
    this.stop()
    this.over()
  }
}
