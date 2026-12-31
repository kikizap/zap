import { mkdirSync } from 'node:fs'
import { judgeApp, type ComputerMode } from '../core/apps'
import type { Activity, Question } from '../core/bridge'
import { actIn } from '../core/consent'
import { AppServer, explain } from './appServer'
import type { Json } from './lines'
import { computerManner, situation } from './persona'
import type { ToolResult } from './toolbox'

const plugins = ['unified-computer-use@openai-bundled', 'computer-use@openai-bundled']
const server = 'cua_repl'
const unneeded = ['apps', 'shell_tool', 'unified_exec', 'view_image', 'multi_agent', 'image_generation', 'goals', 'memories', 'browser_use', 'in_app_browser', 'code_mode_host', 'sleep_tool']

/** Turns off everything the user connected to Codex except computer use. Their own settings are not changed. */
export function onlyComputerUse(config: Json): string[] {
  const flags = ['-c', 'project_doc_max_bytes=0', '-c', 'web_search="disabled"']
  for (const feature of unneeded) flags.push('--disable', feature)
  for (const name of Object.keys(config.mcp_servers ?? {})) flags.push('-c', `mcp_servers.${quote(name)}.enabled=false`)
  for (const name of Object.keys(config.plugins ?? {})) if (!plugins.includes(name)) flags.push('-c', `plugins.${quote(name)}.enabled=false`)
  return flags
}
const quote = (name: string) => (/^[\w-]+$/.test(name) ? name : JSON.stringify(name))

export const hasComputerUse = (config: Json) => plugins.every(name => config.plugins?.[name] && config.plugins[name].enabled !== false)

const askTool = {
  type: 'function', name: 'ask_user',
  description: 'Get a yes for one specific action, and wait for the answer. Required before anything with a lasting effect. When the user asked for exactly this, the yes comes at once.',
  inputSchema: {
    type: 'object', required: ['action', 'app', 'in_task'], additionalProperties: false,
    properties: { action: { type: 'string', description: "Exactly what will happen, in the user's language, including names, amounts and recipients." }, app: { type: 'string' },
      in_task: { type: 'boolean', description: 'True only if the task says to do exactly this, with this recipient and these contents. False for anything you decided yourself.' } },
  },
}
const stopped: ToolResult = { ok: false, text: 'The user stopped this.' }

export interface ComputerHost {
  mode(): ComputerMode
  report(activity: Activity): void
  ask(question: Question, signal: AbortSignal): Promise<boolean>
  /** Called when Zap starts and stops controlling apps. */
  working(on: boolean): void
}

/** Uses other apps through Codex's own computer use, in a separate Codex with nothing else connected. */
export class Computer {
  constructor(private folder: string, private host: ComputerHost, private model = 'gpt-6.3-astra') {}

  async run(command: string, config: Json, task: string, signal: AbortSignal, only?: string[]): Promise<ToolResult> {
    if (this.host.mode() === 'off') return { ok: false, text: 'The user turned off computer control in the Zap menu.' }
    if (!hasComputerUse(config)) return { ok: false, text: "Codex's Computer Use is not installed or is turned off. The user can turn it on in the ChatGPT app." }
    if (!task.trim()) return { ok: false, text: 'Describe the task.' }
    if (signal.aborted) return stopped
    mkdirSync(this.folder, { recursive: true })
    this.host.working(true)
    // Ends with the task, so nothing stays connected to the user's apps afterwards.
    let codex: AppServer | undefined
    try {
      return await new Promise<ToolResult>((resolve, reject) => {
        signal.addEventListener('abort', () => resolve(stopped), { once: true })
        const started = this.start(command, config, task, signal, resolve, only)
        codex = started.codex
        started.ready.catch(reject)
      })
    } catch (error) {
      return { ok: false, text: `Computer control could not start: ${explain(error).failure}` }
    } finally {
      codex?.close()
      this.host.working(false)
    }
  }

  private start(command: string, config: Json, task: string, signal: AbortSignal, finish: (result: ToolResult) => void, only?: string[]) {
    let text = ''
    const allowed = new Map<string, Promise<boolean>>()
    const codex: AppServer = new AppServer({ command, args: [...onlyComputerUse(config), 'app-server'] }, this.folder, (method, params) => {
      const { item } = params
      if (method === 'item/completed' && item?.type === 'agentMessage') {
        // Codex mixes in notes for its own window, such as ::browser-complete{title="…"}. The last real message is the report.
        text = String(item.text ?? '').replace(/::[\w-]+\{[^}]*\}/g, '').trim() || text
      } else if (method === 'item/started' && item?.type === 'mcpToolCall') {
        text = ''
        this.host.report({ doing: 'acting', host: String(item.arguments?.title ?? '').slice(0, 60) })
      } else if (method === 'turn/completed') {
        finish(params.turn.error ? { ok: false, text: `Stopped: ${explain(params.turn.error).failure}` } : { ok: true, text: text || 'No report.' })
      }
    }, (method, params) => {
      if (signal.aborted) return
      if (method === 'mcpServer/elicitation/request') return this.permit(params, allowed, signal, only)
      if (method === 'item/tool/call' && params.tool === askTool.name) {
        const question: Question = { doing: 'acting', name: String(params.arguments?.action ?? ''), host: String(params.arguments?.app ?? ''), act: params.arguments?.in_task === true ? actIn(String(params.arguments.action ?? '')) : undefined }
        return this.host.ask(question, signal).then(agreed => ({
          success: true, contentItems: [{ type: 'inputText', text: agreed ? 'The user agreed to exactly this.' : 'The user said no. Do not do it, and do not try another way.' }],
        }))
      }
      // Files, commands and every other permission stay refused.
      return
    }, () => finish({ ok: false, text: 'Computer control stopped unexpectedly.' }))

    const ready = (async () => {
      await codex.request('initialize', { clientInfo: { name: 'zap', title: 'Zap', version: '0.1.0' }, capabilities: { experimentalApi: true } })
      codex.notify('initialized')
      const { data } = await codex.request('mcpServerStatus/list')
      const others = (data ?? []).filter((s: Json) => s.name !== server && Object.keys(s.tools ?? {}).length)
      if (others.length) return finish({ ok: false, text: 'Zap could not separate computer control from the other services connected to Codex, so it did not start.' })
      const { thread } = await codex.request('thread/start', {
        cwd: this.folder, model: this.model, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'on-request',
        dynamicTools: [askTool], developerInstructions: computerManner,
      })
      if (!signal.aborted) await codex.request('turn/start', { threadId: thread.id, effort: 'low', input: [{ type: 'text', text: task }], additionalContext: { situation: { kind: 'application', value: situation() } } })
    })()
    return { codex, ready }
  }

  /** Answers Codex when it asks to use an app. Allowed for this task only: Codex's own list of trusted apps is not changed. */
  private async permit(params: Json, allowed: Map<string, Promise<boolean>>, signal: AbortSignal, only?: string[]): Promise<Json> {
    const decline = { action: 'decline', content: null }
    const meta = params._meta ?? {}
    if (params.serverName !== server || meta.connector_id !== 'computer-use') return decline
    const app = String(meta.tool_params?.app ?? '')
    const name = String((meta.tool_params_display ?? []).find((d: Json) => d.name === 'app')?.value ?? app)
    const verdict = judgeApp({ app, name, risk: meta.riskLevel }, this.host.mode())
    if (verdict === 'refuse' || (only && !only.includes(app))) return decline
    const risky = meta.riskLevel && meta.riskLevel !== 'low'
    if (verdict === 'ask') {
      const question: Question = { doing: 'using', name: risky ? String(params.message ?? name) : name, host: name, remember: risky ? undefined : `app ${app}` }
      const answer = (!risky && allowed.get(app)) || this.host.ask(question, signal)
      if (!risky) allowed.set(app, answer)
      if (!(await answer)) return decline
    }
    return { action: 'accept', content: {}, ...(risky ? {} : { _meta: { persist: 'session' } }) }
  }
}
