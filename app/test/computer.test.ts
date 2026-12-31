import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { judgeApp } from '../src/core/apps'
import { Computer, hasComputerUse, onlyComputerUse } from '../src/main/computer'

const use = (app: string, name = app, risk = 'low') => ({ app, name, risk })

describe('which apps Zap may use', () => {
  it.each([['com.apple.calculator', 'Calculator'], ['com.apple.Notes', '메모'], ['com.kakao.KakaoTalkMac', '카카오톡'], ['com.apple.iCal', 'Calendar']])(
    '%s is automatic by default', (app, name) => expect(judgeApp(use(app, name), 'auto')).toBe('allow'))
  it.each([
    ['com.apple.Terminal', '터미널'], ['com.googlecode.iterm2', 'iTerm'], ['com.apple.systempreferences', 'System Settings'], ['x', '시스템 설정'],
    ['com.apple.Passwords', 'Passwords'], ['com.1password.1password', '1Password'], ['com.apple.keychainaccess', 'Keychain Access'],
    ['com.openai.chat', 'ChatGPT'], ['com.kikizap.zap', 'Zap'], ['com.google.Chrome', 'Google Chrome'], ['com.apple.Safari', 'Safari'], ['', ''],
  ])('%s is never used', (app, name) => {
    expect(judgeApp(use(app, name), 'auto')).toBe('refuse')
    expect(judgeApp(use(app, name), 'ask')).toBe('refuse')
  })
  it('asks when the user wants that or Codex calls it risky', () => {
    expect(judgeApp(use('com.apple.Notes'), 'ask')).toBe('ask')
    expect(judgeApp(use('com.apple.Notes', 'Notes', 'high'), 'auto')).toBe('ask')
    expect(judgeApp(use('com.apple.Notes'), 'off')).toBe('refuse')
  })
})

const wanted = { 'unified-computer-use@openai-bundled': { enabled: true }, 'computer-use@openai-bundled': {} }

it('turns off everything else the user connected to Codex', () => {
  const flags = onlyComputerUse({ mcp_servers: { slack: {}, 'my server': {} }, plugins: { ...wanted, 'chrome@openai-bundled': {} } })
  expect(flags).toEqual(expect.arrayContaining(['mcp_servers.slack.enabled=false', 'mcp_servers."my server".enabled=false', 'plugins."chrome@openai-bundled".enabled=false']))
  expect(flags.join(' ')).not.toContain('computer-use@openai-bundled')
  expect(hasComputerUse({ plugins: wanted })).toBe(true)
  expect(hasComputerUse({ plugins: { ...wanted, 'computer-use@openai-bundled': { enabled: false } } })).toBe(false)
})

describe('computer task', () => {
  function setUp(mode: 'auto' | 'ask' | 'off', agree = true) {
    const host = { mode: () => mode, report: vi.fn(), ask: vi.fn(async () => agree), working: vi.fn() }
    const computer = new Computer(mkdtempSync(join(tmpdir(), 'zap-')), host)
    const run = (task: string, signal = new AbortController().signal) =>
      computer.run(join(import.meta.dirname, 'fakeComputer.mjs'), { plugins: wanted }, task, signal)
    return { host, run }
  }

  it('uses an ordinary app without asking', async () => {
    const { host, run } = setUp('auto')
    expect(await run('com.apple.calculator')).toEqual({ ok: true, text: 'accept session, accept session' })
    expect(host.ask).not.toHaveBeenCalled()
    expect(host.working.mock.calls).toEqual([[true], [false]])
  })
  it('never uses a terminal, even in automatic mode', async () => {
    expect((await setUp('auto').run('com.apple.Terminal')).text).toBe('decline, decline')
  })
  it('asks once per app when the user prefers that', async () => {
    const yes = setUp('ask'), no = setUp('ask', false)
    expect((await yes.run('com.apple.Notes')).text).toBe('accept session, accept session')
    expect(yes.host.ask).toHaveBeenCalledTimes(1)
    expect((await no.run('com.apple.Notes')).text).toBe('decline, decline')
  })
  it('asks before a lasting effect in automatic mode too', async () => {
    const { host, run } = setUp('auto', false)
    expect((await run('send')).text).toContain('said no')
    expect(host.ask).toHaveBeenCalledWith({ doing: 'acting', name: 'Send it', host: 'Mail' }, expect.anything())
  })
  it('does not start when another service is still connected, or when turned off', async () => {
    vi.stubEnv('ZAP_TEST_LEAK', '1')
    expect((await setUp('auto').run('com.apple.calculator')).text).toContain('could not separate')
    vi.unstubAllEnvs()
    expect((await setUp('off').run('com.apple.calculator')).ok).toBe(false)
  })
  it('stops at once', async () => {
    const { host, run } = setUp('auto'), stop = new AbortController()
    setTimeout(() => stop.abort(), 300)
    expect((await run('forever', stop.signal)).text).toContain('stopped')
    expect(host.working).toHaveBeenLastCalledWith(false)
  })
})
