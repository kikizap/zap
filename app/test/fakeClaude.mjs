// A stand-in for Claude Code's streaming JSON mode.
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const mode = process.argv[2]
let interrupted = false, heard = 0
const out = message => process.stdout.write(JSON.stringify(message) + '\n')
const delta = text => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })
const done = (result, is_error = false) => out({ type: 'result', subtype: 'success', is_error, result })

async function rpc(method, params) {
  const { url, headers } = JSON.parse(readFileSync(process.argv.at(-1), 'utf8')).mcpServers.zap
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return (await response.json()).result
}

async function answer(text, note) {
  heard++
  if (text === 'recall') { delta(`${heard}|${note.split('\n\n').slice(1).map(part => part.split('\n').at(-1)).join('; ')}`); return done('') }
  if (text === 'tool') {
    delta('Let me look. ')
    const { tools } = await rpc('tools/list')
    const result = await rpc('tools/call', { name: tools[0].name, arguments: { url: 'x' } })
    delta(`${!result.isError} ${result.content[0].text}`)
    return done('')
  }
  if (mode === 'signedOut') return done('Not logged in · Please run /login', true)
  if (text === 'crash') process.exit(1)
  if (text === 'limit') return done("You've hit your limit · resets 3pm", true)
  if (text === 'slow') {
    interrupted = false
    while (!interrupted) {
      delta('.')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    delta('LATE')
    return out({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [] })
  }
  delta('You said: ')
  delta(text)
  done('')
}

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'control_request') interrupted = true
  else answer(message.message.content.split('\n').at(-1), /<note>([^]*)<\/note>/.exec(message.message.content)[1])
}
