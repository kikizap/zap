#!/usr/bin/env node
// A stand-in for a Codex app server with computer use. The task decides what it does.
import { createInterface } from 'node:readline'

const out = message => process.stdout.write(JSON.stringify(message) + '\n')
const waiting = new Map()
let next = 100
const ask = (method, params) => new Promise(resolve => { waiting.set(++next, resolve); out({ id: next, method, params }) })
const permit = app => ask('mcpServer/elicitation/request', {
  serverName: 'cua_repl', message: 'Allow?',
  _meta: { connector_id: 'computer-use', riskLevel: 'low', tool_params: { app }, tool_params_display: [{ name: 'app', value: app }] },
})

async function work(task) {
  if (task === 'forever') return
  let text
  if (task === 'send') text = (await ask('item/tool/call', { tool: 'ask_user', arguments: { action: 'Send it', app: 'Mail' } })).result.contentItems[0].text
  else {
    const answers = [await permit(task), await permit(task)].map(({ result }) => [result.action, result._meta?.persist].filter(Boolean).join(' '))
    text = answers.join(', ')
  }
  const say = words => out({ method: 'item/completed', params: { item: { type: 'agentMessage', text: words } } })
  say(`::browser-complete{title="x"}${text}`)
  say('::browser-complete{title="done"}')
  out({ method: 'turn/completed', params: { turn: { id: 't' } } })
}

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, ...rest } = JSON.parse(line)
  if (id === undefined) continue
  if (!method) { waiting.get(id)?.(rest); continue }
  let result = {}
  if (method === 'mcpServerStatus/list') result = { data: [{ name: 'cua_repl', tools: { js: {} } }, { name: 'slack', tools: process.env.ZAP_TEST_LEAK ? { send: {} } : {} }] }
  if (method === 'thread/start') result = { thread: { id: 'thread' } }
  out({ id, result })
  if (method === 'turn/start') void work(params.input[0].text)
}
