import { spawn } from 'node:child_process'

export type Json = Record<string, any>
export interface Command { command: string; args: string[] }

/** A program that exchanges one JSON message per line over its standard input and output. */
export class JsonLines {
  private child
  private closed = false

  constructor({ command, args }: Command, cwd: string, onMessage: (message: Json) => void, private onExit: () => void, env = process.env) {
    this.child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    let buffer = ''
    this.child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (buffer + chunk).split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        let message: unknown
        try { message = JSON.parse(line) } catch { continue }
        if (message && typeof message === 'object' && !this.closed) onMessage(message)
      }
    })
    this.child.on('error', () => this.ended())
    this.child.on('close', () => this.ended())
    // Writing to a program that just quit is reported through `close`.
    this.child.stdin.on('error', () => {})
  }

  get open() { return !this.closed }

  write(message: Json) {
    if (this.child.stdin.writable) this.child.stdin.write(JSON.stringify(message) + '\n')
  }

  /** Stops the program without calling `onExit`. */
  close() {
    if (this.closed) return
    this.closed = true
    this.child.kill()
  }

  private ended() {
    if (this.closed) return
    this.closed = true
    this.onExit()
  }
}
