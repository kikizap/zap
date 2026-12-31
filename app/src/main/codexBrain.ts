import { mkdirSync } from 'node:fs'
import type { Language } from '../core/catalog'
import { AppServer, explain } from './appServer'
import { hasComputerUse, type Computer } from './computer'
import type { Command, Json } from './lines'
import { character, manner, operatorManner, situation } from './persona'
import { browserTools, fencedTools, lookupTools, type ToolResult, type ToolSpec } from './toolbox'
import { BrainError, Turn, TurnBrain, type Tools } from './turnBrain'

const taskTool: ToolSpec = {
  name: 'browser_task',
  description: 'Hand a task on a website to a careful helper that sees the page, clicks, types and checks its work. It remembers earlier tasks in this conversation.',
  inputSchema: { type: 'object', properties: { task: { type: 'string', description: "The complete task in the user's language." } }, required: ['task'], additionalProperties: false },
}
const computerTool: ToolSpec = {
  name: 'computer_task',
  description: "Hand a task in an app on the user's computer to a helper that sees and uses apps. Not for websites. It remembers nothing, so include everything it needs.",
  inputSchema: { type: 'object', properties: { task: { type: 'string', description: "The complete task in the user's language." } }, required: ['task'], additionalProperties: false },
}
const withApps = 'For steps in an app on the computer, use computer_task with everything it needs, such as the full text to write.'
const taskLimit = 60

/** One browser task, worked on by the stronger model in a thread of its own. */
interface Task { tools: Tools; /** Apps it may use besides the browser. */ apps: string[]; sites: Set<string>; id?: string; text: string; steps: number; signal: AbortSignal; finish(result: ToolResult): void }

/**
 * Talks to the Codex the user installed, on the ChatGPT plan they signed in to there.
 *
 * Zap never reads or copies the sign-in token. Conversations run in an isolated thread
 * without files, personal instructions or connected services. The only tools are Zap's own.
 */
export class CodexBrain extends TurnBrain {
  private connection?: Promise<AppServer>
  private server?: AppServer
  private thread?: string
  /** The thread for the talk, from the moment it is asked for. */
  private opening?: Promise<string>
  private models: { id: string; isDefault?: boolean }[] = []
  private config: Json = {}
  private operator?: string
  private task?: Task

  /** The user's message has a web address, and the AI has not been reminded of it. */
  private webAsked = false

  constructor(
    toolbox: Tools,
    private folder: string,
    private locate: () => string | undefined,
    /** Codex would otherwise search by itself, out of the user's sight and past Zap's rules for websites. */
    private args = ['-c', 'web_search="disabled"', 'app-server'],
    /** Quick answers come from the first model. Browser tasks go to the second. */
    private preferred = { chat: 'gpt-6-luna', operator: 'gpt-6.3-astra' },
    /** Left out where controlling other apps is not supported. */
    private computer?: Computer,
  ) { super(toolbox) }

  shutDown() {
    this.server?.close()
    this.server = this.thread = this.opening = this.connection = this.operator = this.holds = undefined
    this.task?.finish({ ok: false, text: 'The browser helper stopped.' })
  }

  protected explain(error: unknown) { return explain(error) }

  protected forget() { this.thread = this.opening = this.operator = undefined }

  protected get occupied() { return super.occupied || !!this.task }

  protected prepare(): Promise<string> {
    const opening: Promise<string> = (this.opening ??= this.connect().then(server => {
      const extra = this.computer && hasComputerUse(this.config) ? [computerTool] : []
      return this.startThread(server, this.preferred.chat, manner, [...lookupTools, taskTool, ...extra, ...(this.toolbox.extra?.() ?? [])])
    }).then(id => {
      if (this.opening === opening) this.thread = id
      return id
    }, error => {
      if (this.opening === opening) this.opening = undefined
      throw error
    }))
    return opening
  }

  protected async start(turn: Turn, message: string, language: Language, background: Record<string, string>) {
    const thread = await this.prepare(), server = await this.connect()
    if (turn.cancelled) return turn.end()
    this.active = turn
    this.webAsked = /https?:\/\/\S/i.test(message)
    const result = await server.request('turn/start', {
      threadId: thread, effort: 'low',
      input: [{ type: 'text', text: message }],
      additionalContext: Object.fromEntries(Object.entries({ situation: situation(language), ...background }).map(([name, value]) => [name, { kind: 'application', value }])),
    })
    turn.id ??= result.turn?.id
    if (turn.cancelled) this.interrupt(turn)
  }

  protected interrupt(turn: Turn) {
    if (!turn.id || !this.server || !this.thread) return
    this.server.request('turn/interrupt', { threadId: this.thread, turnId: turn.id }).catch(() => {})
  }

  private connect() {
    this.connection ??= this.open().catch(error => {
      this.shutDown()
      throw error
    })
    return this.connection
  }

  private async open() {
    const command = this.locate()
    if (!command) throw new BrainError('codexMissing')
    mkdirSync(this.folder, { recursive: true })
    const codex: Command = { command, args: this.args }
    const server: AppServer = new AppServer(codex, this.folder, (method, params) => this.receive(method, params), (method, params) => {
      const work = method === 'item/tool/call' && this.callTool(params)
      return work ? work.then(asToolOutput) : undefined
    }, () => {
      if (this.server !== server) return
      this.shutDown()
      this.active?.end('codexUnavailable')
    })
    this.server = server
    await server.request('initialize', {
      clientInfo: { name: 'zap', title: 'Zap', version: '0.1.0' },
      capabilities: { experimentalApi: true },
    })
    server.notify('initialized')
    const { account } = await server.request('account/read')
    if (account?.type !== 'chatgpt') throw new BrainError('codexSignedOut')

    this.models = (await server.request('model/list')).data ?? []
    if (this.computer) this.config = await server.request('config/read', { includeLayers: false }).then(({ config }) => config ?? {}, () => ({}))
    return server
  }

  private async startThread(server: AppServer, model: string, instructions: string, tools: ToolSpec[]): Promise<string> {
    const { thread } = await server.request('thread/start', {
      cwd: this.folder, model: (this.models.find(m => m.id === model) ?? this.models.find(m => m.isDefault))?.id,
      ephemeral: true, isolatedDynamicTools: true, dynamicTools: tools.map(tool => ({ type: 'function', ...tool })), environments: [],
      sandbox: 'read-only', approvalPolicy: 'never',
      baseInstructions: character, developerInstructions: instructions,
    })
    if (!thread?.id) throw new BrainError('codexUnavailable')
    return thread.id
  }

  private callTool(params: Json): Promise<ToolResult> | undefined {
    const { task } = this
    if (task && params.threadId === this.operator) {
      if (task.signal.aborted) return
      if (++task.steps > taskLimit) return Promise.resolve({ ok: false, text: 'That is enough steps. Report what you have so far.' })
      task.text = ''
      if (params.tool === computerTool.name) {
        const { computer } = this, command = this.locate()
        if (!task.apps.length || !computer || !command) return Promise.resolve({ ok: false, text: 'Using apps needs Codex on a Mac.' })
        return computer.run(command, this.config, String(params.arguments?.task ?? ''), task.signal, task.apps)
      }
      return task.tools.call(params.tool, params.arguments, task.signal).then(result => {
        if (result.view) try { task.sites.add(new URL(result.view.url).hostname) } catch { /* An empty page. */ }
        return result
      })
    }
    // The first request can arrive before the answer to turn/start has been handled.
    if (this.active && params.threadId === this.thread) this.active.id ??= params.turnId
    if (params.turnId !== this.active?.id) return
    if (params.tool === computerTool.name) {
      const { computer } = this, command = this.locate()
      if (!computer || !command) return
      // "Reply in my mail" with a web address is about that website, not the mail app on this computer.
      if (this.webAsked) {
        this.webAsked = false
        return Promise.resolve({ ok: false, text: 'Nothing was done. The user gave a web address, so do this on that website with browser_task. Only if they also asked for an app on this computer, call computer_task again.' })
      }
      return this.useWith(signal => computer.run(command, this.config, String(params.arguments?.task ?? ''), signal))
    }
    if (params.tool !== taskTool.name) return this.use(params.tool, params.arguments)
    return this.useWith(signal => this.operate(String(params.arguments?.task ?? ''), signal))
  }

  /** Works through a mini-app's instructions with the tools it is allowed, in a conversation of its own. */
  async carryOut(goal: string, tools: Tools, signal: AbortSignal, apps: string[] = []): Promise<ToolResult> {
    try { await this.connect() } catch (error) { return { ok: false, text: `Codex is not ready: ${explain(error).failure}` } }
    if (this.task) return { ok: false, text: 'The browser helper is busy with another task.' }
    // Neither side sees what the other was doing.
    const usual = this.operator
    this.operator = undefined
    try { return await this.operate(goal, signal, tools, apps) } finally { this.operator = usual }
  }

  /** Uses only the named apps for a mini-app. */
  async useApps(task: string, apps: string[], signal: AbortSignal): Promise<ToolResult> {
    try { await this.connect() } catch (error) { return { ok: false, text: `Codex is not ready: ${explain(error).failure}` } }
    const command = this.locate()
    return this.computer && command ? this.computer.run(command, this.config, task, signal, apps) : { ok: false, text: 'Using apps needs Codex on a Mac.' }
  }

  private async operate(goal: string, signal: AbortSignal, tools: Tools = this.toolbox, apps: string[] = []): Promise<ToolResult> {
    const { server } = this
    if (!server || !goal.trim()) return { ok: false, text: 'Describe the task.' }
    const pages = tools === this.toolbox ? browserTools : fencedTools
    this.operator ??= await this.startThread(server, this.preferred.operator, apps.length ? `${operatorManner} ${withApps}` : operatorManner, apps.length ? [...pages, computerTool] : pages)
    const threadId = this.operator
    return new Promise(resolve => {
      const task: Task = {
        tools, apps, sites: new Set(), text: '', steps: 0, signal,
        finish: result => {
          if (this.task !== task) return
          this.task = undefined
          signal.removeEventListener('abort', stop)
          resolve(result)
        },
      }
      const stop = () => {
        if (task.id) server.request('turn/interrupt', { threadId, turnId: task.id }).catch(() => {})
        // A stopped thread can still be winding down, so the next task starts a new one.
        if (this.operator === threadId) this.operator = undefined
        task.finish({ ok: false, text: 'The user stopped this.' })
      }
      this.task = task
      signal.addEventListener('abort', stop)
      if (signal.aborted) return stop()
      server.request('turn/start', { threadId, effort: 'medium', input: [{ type: 'text', text: goal }], additionalContext: { situation: { kind: 'application', value: situation() } } }).then(({ turn }) => {
        task.id ??= turn?.id
        if (signal.aborted) server.request('turn/interrupt', { threadId, turnId: task.id }).catch(() => {})
      }, () => task.finish({ ok: false, text: 'The browser helper could not start.' }))
    })
  }

  private receive(method: string, params: Json) {
    if (params.threadId && params.threadId !== this.thread) return this.receiveTask(method, params)
    const id = params.turnId ?? params.turn?.id
    const turn = this.active
    if (!id || !turn || (turn.id && turn.id !== id)) return
    turn.id = id
    if (method === 'item/agentMessage/delta') turn.add(params.delta)
    else if (method === 'turn/completed') turn.end(params.turn.error ? explain(params.turn.error).failure : undefined)
  }

  private receiveTask(method: string, params: Json) {
    const { task } = this
    if (!task || params.threadId !== this.operator) return
    task.id ??= params.turnId ?? params.turn?.id
    if (method === 'item/agentMessage/delta') task.text += params.delta
    else if (method === 'turn/completed') {
      const failed = params.turn.error
      task.finish(failed ? { ok: false, text: `The browser helper stopped: ${explain(failed).failure}` } : { ok: true, text: (task.text || 'No report.') + (task.tools === this.toolbox && task.sites.size ? `\n(Websites used: ${[...task.sites].join(', ')})` : '') })
    }
  }
}

function asToolOutput({ ok, text, picture }: ToolResult): Json {
  return { success: ok, contentItems: [{ type: 'inputText', text }, ...(picture ? [{ type: 'inputImage', imageUrl: picture }] : [])] }
}
