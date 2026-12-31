import { JsonLines, type Command, type Json } from './lines'
import { BrainError } from './turnBrain'

export function explain(error: unknown): BrainError {
  if (error instanceof BrainError) return error
  const details = (JSON.stringify(error) ?? '').toLowerCase()
  if (/usage ?limit/.test(details)) return new BrainError('codexLimit')
  if (details.includes('unauthorized')) return new BrainError('codexSignedOut')
  return new BrainError('codexUnavailable')
}

type Waiting = { resolve(result: Json): void; reject(error: BrainError): void; timer: NodeJS.Timeout }

/** Requests and notifications for `codex app-server`. */
export class AppServer {
  private lines
  private nextId = 0
  private waiting = new Map<number, Waiting>()

  constructor(command: Command, cwd: string, private onNotification: (method: string, params: Json) => void,
    private onRequest: (method: string, params: Json) => Promise<Json> | undefined, onExit: () => void) {
    this.lines = new JsonLines(command, cwd, message => this.receive(message), () => {
      this.failWaiting()
      onExit()
    })
  }

  request(method: string, params: Json = {}): Promise<Json> {
    return new Promise((resolve, reject) => {
      if (!this.lines.open) return reject(new BrainError('codexUnavailable'))
      const id = ++this.nextId
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new BrainError('codexUnavailable'))
      }, 20_000)
      this.waiting.set(id, { resolve, reject, timer })
      this.lines.write({ id, method, params })
    })
  }

  notify(method: string) { this.lines.write({ method }) }

  close() {
    this.lines.close()
    this.failWaiting()
  }

  private receive(message: Json) {
    if (typeof message.method === 'string') {
      if (message.id === undefined) return this.onNotification(message.method, message.params ?? {})
      const { id } = message
      const refuse = () => this.lines.write({ id, error: { code: -32601, message: 'Zap does not support this request' } })
      // Codex may only ask for Zap's own tools. Requests for any other permission are refused.
      const work = this.onRequest(message.method, message.params ?? {})
      if (work) work.then(result => this.lines.write({ id, result }), refuse)
      else refuse()
      return
    }
    const waiting = this.waiting.get(message.id)
    if (!waiting) return
    this.waiting.delete(message.id)
    clearTimeout(waiting.timer)
    if (message.error) waiting.reject(explain(message.error))
    else waiting.resolve(message.result ?? {})
  }

  private failWaiting() {
    for (const { reject, timer } of this.waiting.values()) {
      clearTimeout(timer)
      reject(new BrainError('codexUnavailable'))
    }
    this.waiting.clear()
  }
}
