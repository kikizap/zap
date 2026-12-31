import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClaudeBrain } from '../src/main/claudeBrain'
import { CodexBrain } from '../src/main/codexBrain'
import type { ToolResult } from '../src/main/toolbox'
import type { TurnBrain } from '../src/main/turnBrain'

describe.each([
  ['codex', CodexBrain, 'fakeCodex.mjs'],
  ['claude', ClaudeBrain, 'fakeClaude.mjs'],
] as const)('%s', (name, Kind, file) => {
  let brain: TurnBrain
  const used: unknown[] = []
  let work = async (_: AbortSignal): Promise<ToolResult> => ({ ok: true, text: 'a page' })
  const toolbox = { call: (tool: string, input: unknown, signal: AbortSignal) => { used.push([tool, input]); return work(signal) } }
  afterEach(() => brain.shutDown())

  function start(mode = 'normal') {
    brain = new Kind(toolbox, mkdtempSync(join(tmpdir(), 'zap-')), () => (mode === 'missing' ? undefined : process.execPath),
      [join(import.meta.dirname, file), mode])
  }
  async function ask(message: string) {
    let answer = ''
    const outcome = await brain.reply(message, 'en', text => { answer = text })
    return outcome.ok ? answer : outcome.failure
  }

  it('keeps one conversation open across messages', async () => {
    start()
    expect(await ask('one')).toBe('You said: one')
    expect(await ask('두 번째')).toBe('You said: 두 번째')
  })

  it('knows one talk at a time, and is told about an earlier one', async () => {
    start()
    const recall = async (about: object) => {
      let answer = ''
      await brain.reply('recall', 'en', text => { answer = text }, about)
      return answer.split('|')[1]
    }
    await brain.reply('hi', 'en', () => {}, { talk: 'a', earlier: '' })
    // It has been part of this one, so nothing is told twice.
    expect(await recall({ talk: 'a', earlier: 'User: hi' })).toBe('')
    expect(await recall({ talk: 'b', earlier: '' })).toBe('')
    expect(await recall({ talk: 'a', earlier: 'User: hi', screen: 'A calendar' })).toMatch(/User: hi; .*A calendar/)
    await ask('crash')
    expect(await recall({ talk: 'a', earlier: 'User: hi' })).toMatch(/User: hi$/)
  })

  it('gets ready before the first message, once, and for the talk that is on screen', async () => {
    start()
    const recall = async (about: object) => {
      let answer = ''
      await brain.reply('recall', 'en', text => { answer = text }, about)
      return answer
    }
    brain.warm()
    brain.warm()
    // One thread for Codex, one program for Claude Code.
    expect(await recall({ talk: 'a', earlier: 'User: hi' })).toMatch(/^1\|.*User: hi$/)
    brain.warm('a')
    expect(await recall({ talk: 'a', earlier: 'User: hi' })).toBe(name === 'codex' ? '1|' : '2|')
    brain.warm(undefined)
    expect(await recall({ talk: 'b', earlier: 'User: other' })).toMatch(name === 'codex' ? /^2\|.*User: other$/ : /^1\|.*User: other$/)
  })

  it('says what is wrong only when there is a message', async () => {
    start('missing')
    brain.warm()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(await ask('hi')).toBe(name === 'codex' ? 'codexMissing' : 'claudeMissing')
  })

  it('never leaks a cancelled answer into the next one', async () => {
    start()
    let old = ''
    await brain.reply('slow', 'en', text => {
      old = text
      brain.cancel()
    })
    expect(old).toBe('.')
    expect(await ask('next')).toBe('You said: next')
  })

  it('lets a new message replace one still being answered', async () => {
    start()
    let begun!: () => void
    const started = new Promise<void>(resolve => { begun = resolve })
    void brain.reply('slow', 'en', () => begun())
    await started
    expect(await ask('next')).toBe('You said: next')
  })

  it('recovers after the program quits', async () => {
    start()
    expect(await ask('crash')).toBe(`${name}Unavailable`)
    expect(await ask('back')).toBe('You said: back')
  })

  it("uses Zap's tools and keeps only the final answer", async () => {
    start()
    expect(await ask('tool')).toBe('true a page')
    expect(used).toEqual([['browser_open', { url: 'x' }]])
  })

  it.runIf(name === 'codex')('hands browser tasks to a second thread that sees pictures', async () => {
    start()
    work = async () => ({ ok: true, text: 'a page', picture: 'data:image/jpeg;base64,AA==' })
    used.length = 0
    expect(await ask('task find it')).toBe('find it: inputText+inputImage')
    expect(await ask('task and this')).toBe('and this: inputText+inputImage')
    expect(used).toEqual([['browser_click', { ref: 1 }], ['browser_click', { ref: 1 }]])
    let stopped = false
    work = signal => new Promise(resolve => {
      signal.addEventListener('abort', () => { stopped = true; resolve({ ok: false, text: '' }) })
      brain.cancel()
    })
    await ask('task stop me')
    expect(stopped).toBe(true)
    work = async () => ({ ok: true, text: 'a page' })
    expect(await ask('task again')).toBe('again: inputText')
  })

  it('stops a tool that is still working', async () => {
    start()
    let stopped = false
    work = signal => new Promise(resolve => {
      signal.addEventListener('abort', () => { stopped = true; resolve({ ok: false, text: 'stopped' }) })
      brain.cancel()
    })
    await ask('tool')
    expect(stopped).toBe(true)
    expect(await ask('next')).toBe('You said: next')
  })

  it('lets go when the user switches to another program', async () => {
    start()
    let begun!: () => void
    const started = new Promise<void>(resolve => { begun = resolve })
    const waiting = brain.reply('slow', 'en', () => begun())
    await started
    brain.quit()
    expect(await waiting).toEqual({ ok: true })
    expect(await ask('back')).toBe('You said: back')
  })

  it.each([
    ['normal', 'limit', 'Limit'], ['signedOut', 'hi', 'SignedOut'], ['missing', 'hi', 'Missing'],
  ])('explains what the user can fix (%s, %s)', async (mode, message, failure) => {
    start(mode)
    expect(await ask(message)).toBe(name + failure)
  })
})

it('gives a mini-app only the apps it named', async () => {
  const run = vi.fn(async () => ({ ok: true, text: 'Written' }))
  const folder = mkdtempSync(join(tmpdir(), 'zap-')), tools = { call: vi.fn(async () => ({ ok: true, text: 'page' })) }
  const brain = new CodexBrain(tools, folder, () => process.execPath, [join(import.meta.dirname, 'fakeCodex.mjs')], undefined, { run } as never)
  const { signal } = new AbortController()
  try {
    expect((await brain.carryOut('note', tools, signal, ['com.apple.Notes'])).ok).toBe(true)
    expect(run).toHaveBeenCalledWith(process.execPath, {}, 'write', expect.any(AbortSignal), ['com.apple.Notes'])
    // Without any apps the tool does nothing, even when it is asked for.
    await brain.carryOut('note', tools, signal)
    expect(run).toHaveBeenCalledTimes(1)
  } finally { brain.quit() }
})

it('goes to the website first when the user gave a web address, and not to an app', async () => {
  const run = vi.fn(async () => ({ ok: true, text: 'Written' }))
  const folder = mkdtempSync(join(tmpdir(), 'zap-')), tools = { call: vi.fn(async () => ({ ok: true, text: 'page' })) }
  const brain = new CodexBrain(tools, folder, () => process.execPath, [join(import.meta.dirname, 'fakeCodex.mjs')], undefined, { run } as never)
  const ask = async (message: string) => {
    let text = ''
    await brain.reply(message, 'en', words => { text = words })
    return text
  }
  try {
    await ask('apps reply in my mail at https://mail.example/')
    // Sent back once. After that the AI may know better, for example when both were asked for.
    expect(run).toHaveBeenCalledTimes(1)
    await ask('apps open the calculator')
    expect(run).toHaveBeenCalledTimes(3)
  } finally { brain.quit() }
})
