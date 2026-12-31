// A stand-in for `codex app-server`.
import { createInterface } from 'node:readline'

const mode = process.argv[2]
const cancelled = new Set()
let turns = 0, threads = 0
const out = message => process.stdout.write(JSON.stringify(message) + '\n')
const delta = (turnId, text) => out({ method: 'item/agentMessage/delta', params: { turnId, delta: text } })
const done = (id, error) => out({ method: 'turn/completed', params: { turn: { id, error } } })

const calls = new Map()
const call = async (threadId, turnId, tool, args) => {
  const id = `call${++turns}`
  out({ id, method: 'item/tool/call', params: { turnId, callId: id, threadId, tool, arguments: args } })
  return (await new Promise(resolve => calls.set(id, resolve))).result
}
async function operate(threadId, turnId, text) {
  const say = words => out({ method: 'item/agentMessage/delta', params: { threadId, turnId, delta: words } })
  say('Looking. ')
  const result = await (text === 'note' ? call(threadId, turnId, 'computer_task', { task: 'write' }) : call(threadId, turnId, 'browser_click', { ref: 1 }))
  if (result) say(`${text}: ${result.contentItems.map(item => item.type).join('+')}`)
  out({ method: 'turn/completed', params: { threadId, turn: { id: turnId } } })
}

async function answer(id, text, context = {}) {
  if (text.startsWith('task ')) {
    const result = await call('thread', id, 'browser_task', { task: text.slice(5) })
    if (result) delta(id, result.contentItems[0].text)
    return done(id)
  }
  if (text.startsWith('apps ')) {
    // An AI that reaches for the computer first, and again after being told something.
    for (let turn = 0; turn < 2; turn++) delta(id, (await call('thread', id, 'computer_task', { task: 'mail' })).contentItems[0].text.slice(0, 40) + '|')
    return done(id)
  }
  if (text === 'tool') {
    delta(id, 'Let me look. ')
    out({ id: 'call', method: 'item/tool/call', params: { turnId: id, callId: 'c', threadId: 'thread', tool: 'browser_open', arguments: { url: 'x' } } })
    const { result } = await new Promise(resolve => calls.set('call', resolve))
    delta(id, `${result.success} ${result.contentItems[0].text}`)
    return done(id)
  }
  if (text === 'crash') process.exit(1)
  if (text === 'limit') return done(id, { codexErrorInfo: 'usageLimitExceeded' })
  if (text === 'slow') {
    while (!cancelled.has(id)) {
      delta(id, '.')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    delta(id, 'LATE')
    return done(id)
  }
  if (text === 'recall') { delta(id, `${threads}|${Object.entries(context).filter(([name]) => name !== 'situation').map(([name, { value }]) => `${name}: ${value.split('\n').at(-1)}`).join('; ')}`); return done(id) }
  delta(id, 'You said: ')
  delta(id, text)
  done(id)
}

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params = {} } = JSON.parse(line)
  if (id === undefined) continue
  if (!method) { calls.get(id)?.(JSON.parse(line)); continue }
  let result = {}
  if (method === 'account/read') result = { account: mode === 'signedOut' ? null : { type: 'chatgpt' } }
  if (method === 'model/list') result = { data: [{ id: 'standard', isDefault: true }] }
  if (method === 'thread/start') {
    threads++
    const chat = params.dynamicTools.some(t => t.name === 'browser_task')
    const isolated = params.isolatedDynamicTools && params.ephemeral && params.dynamicTools.every(t => t.name.startsWith('browser_') || (!chat && t.name === 'computer_task')) &&
      !params.environments.length && params.approvalPolicy === 'never' && params.sandbox === 'read-only'
    if (!isolated || params.model !== 'standard') { out({ id, error: { message: 'unexpected thread options' } }); continue }
    result = { thread: { id: chat ? 'thread' : `operator${threads}` } }
  }
  if (method === 'turn/interrupt') cancelled.add(params.turnId)
  if (method === 'turn/start') {
    const turn = `turn${++turns}`
    out({ id, result: { turn: { id: turn } } })
    if (params.threadId === 'thread') answer(turn, params.input[0].text, params.additionalContext)
    else operate(params.threadId, turn, params.input[0].text)
    continue
  }
  out({ id, result })
}
