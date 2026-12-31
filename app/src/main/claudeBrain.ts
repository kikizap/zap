import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Language } from '../core/catalog'
import { JsonLines, type Json } from './lines'
import { character, manner, situation } from './persona'
import { McpServer } from './mcpServer'
import { BrainError, Turn, TurnBrain, type Tools } from './turnBrain'

const options = [
  '--print', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages',
  // Only Zap's own tools: no built-in tools, connected services, personal settings, skills or saved history.
  '--tools', '', '--allowedTools', 'mcp__zap', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
  '--model', 'haiku', '--system-prompt', `${character}\n\n${manner}`,
]

/** Leaves out keys and session details, so Claude Code uses the plan the user signed in to. */
function cleanEnvironment() {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC_)/.test(name))),
    // Otherwise a question the user has not answered for two minutes is left behind, and the answer goes nowhere.
    CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0', CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '0',
  }
}

/** Talks to the unmodified Claude Code the user installed and signed in to. Zap never reads the sign-in. */
export class ClaudeBrain extends TurnBrain {
  private lines?: JsonLines
  private nextId = 0

  private tools?: McpServer
  private opening?: Promise<JsonLines>

  constructor(toolbox: Tools, private folder: string, private locate: () => string | undefined, private args = options) {
    super(toolbox)
  }

  shutDown() {
    this.lines?.close()
    this.tools?.stop()
    this.lines = this.tools = this.opening = this.holds = undefined
  }

  protected explain(error: unknown) {
    if (error instanceof BrainError) return error
    const details = String(error).toLowerCase()
    if (/log ?in|authenticat|oauth/.test(details)) return new BrainError('claudeSignedOut')
    if (/limit/.test(details)) return new BrainError('claudeLimit')
    return new BrainError('claudeUnavailable')
  }

  /** It cannot start over within one run. */
  protected forget() { this.shutDown() }

  protected prepare() {
    return this.opening ??= this.open().catch(error => {
      this.shutDown()
      throw error
    })
  }

  protected async start(turn: Turn, message: string, language: Language, background: Record<string, string>) {
    const lines = await this.prepare()
    if (turn.cancelled) return turn.end()
    this.active = turn
    lines.write({ type: 'user', message: { role: 'user', content: `<note>${[situation(language), ...Object.values(background)].join('\n\n').replaceAll('</note>', '')}</note>\n${message}` } })
  }

  protected interrupt() {
    this.lines?.write({ type: 'control_request', request_id: `zap_${++this.nextId}`, request: { subtype: 'interrupt' } })
  }

  private async open() {
    const command = this.locate()
    if (!command) throw new BrainError('claudeMissing')
    mkdirSync(this.folder, { recursive: true })
    const tools = (this.tools = new McpServer((name, input) => this.use(name, input), this.toolbox.extra?.()))
    // The key goes in a private file, because other programs can see command-line arguments.
    const config = join(this.folder, 'tools.json')
    rmSync(config, { force: true })
    writeFileSync(config, JSON.stringify(await tools.start()), { mode: 0o600 })
    const lines: JsonLines = new JsonLines({ command, args: [...this.args, '--mcp-config', config] }, this.folder, message => this.receive(message), () => {
      if (this.lines !== lines) return
      this.shutDown()
      this.active?.end('claudeUnavailable')
    }, cleanEnvironment())
    this.lines = lines
    return lines
  }

  private receive(message: Json) {
    const turn = this.active
    if (message.type === 'control_request') {
      // Zap's own tools never need this. Any other permission is refused.
      this.lines?.write({
        type: 'control_response',
        response: { subtype: 'error', request_id: message.request_id, error: 'Zap does not support this request' },
      })
    } else if (message.type === 'stream_event') {
      const { delta } = message.event
      if (message.event.type === 'content_block_delta' && delta.type === 'text_delta') turn?.add(delta.text)
    } else if (message.type === 'result') {
      const failed = message.is_error || message.subtype !== 'success'
      turn?.end(failed ? this.explain(message.result ?? message.errors).failure : undefined)
    }
  }
}
