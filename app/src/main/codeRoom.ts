import { BrowserWindow, ipcMain, session, type WebContents } from 'electron'
import { join } from 'node:path'
import type { Language } from '../core/catalog'
import { Stopwatch } from '../core/stopwatch'
import type { ToolResult, Toolbox } from './toolbox'

/** What each function offered to mini-app code does, in terms of Zap's own browser tools. */
const tools: Record<string, (args: unknown[]) => [string, object]> = {
  open: ([url]) => ['browser_open', { url }],
  read: ([from]) => ['browser_read', { from }],
  back: () => ['browser_back', {}],
  click: ([ref]) => ['browser_click', { ref }],
  type: ([ref, text, enter]) => ['browser_type', { ref, text, enter: enter === true }],
  choose: ([ref, option]) => ['browser_choose', { ref, option }],
  scroll: ([direction]) => ['browser_scroll', { direction }],
  wait: ([seconds]) => ['browser_wait', { seconds }],
}

type Call = (method: string, args: unknown[]) => Promise<unknown>
const rooms = new Map<WebContents, Call>()
ipcMain.handle('room', (event, method: unknown, args: unknown) => {
  const call = rooms.get(event.sender)
  if (!call || typeof method !== 'string' || !Array.isArray(args)) throw new Error('Not available')
  return call(method, args)
})

/** Waiting for pages and for the user does not count towards `timeLimit`, but nothing goes on longer than `longest`. */
const timeLimit = 3 * 60_000, longest = 20 * 60_000, callLimit = 100

/**
 * Runs a mini-app's code in a closed room: a hidden, sandboxed process without files, Node or a network.
 * The only way out is the handful of functions above, which go through the same checks as an AI's requests.
 */
export async function runCode(
  code: string, inputs: object, language: Language, toolbox: Pick<Toolbox, 'call'>, signal: AbortSignal, limit = timeLimit, signIn?: () => Promise<string | undefined>,
): Promise<ToolResult> {
  const own = session.fromPartition('zap-room', { cache: false })
  // Nothing in the room may load or send anything, not even through a proxy or a name lookup.
  own.webRequest.onBeforeRequest((details, decide) => decide({ cancel: !details.url.startsWith('data:text/html,') }))
  await own.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' })
  own.setPermissionRequestHandler((_, __, allow) => allow(false))
  own.setPermissionCheckHandler(() => false)
  const room = new BrowserWindow({
    show: false,
    webPreferences: {
      session: own, preload: join(import.meta.dirname, '../preload/room.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webgl: false, spellcheck: false, backgroundThrottling: false,
    },
  })
  const page = room.webContents
  page.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  page.setWindowOpenHandler(() => ({ action: 'deny' }))
  let calls = 0, late = () => {}
  const watch = new Stopwatch(limit, longest, () => late())
  rooms.set(page, async (method, args) => {
    if (method === 'signIn' && signIn) {
      if (++calls > callLimit) throw new Error('Too many steps.')
      const problem = await watch.during(signIn)
      if (problem) throw new Error(problem)
      return
    }
    const tool = Object.hasOwn(tools, method) ? tools[method] : undefined
    if (!tool) throw new Error('There is no such function.')
    if (++calls > callLimit) throw new Error('Too many steps.')
    const { ok, text, view } = await watch.during(() => toolbox.call(...tool(args), signal))
    if (!ok) throw new Error(text)
    return view && { url: view.url, title: view.title, text: view.text, left: view.left, elements: view.elements }
  })

  let stop = () => {}
  try {
    const policy = "default-src 'none'; script-src 'unsafe-inline'; webrtc 'block'"
    await page.loadURL(`data:text/html,${encodeURIComponent(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">`)}`)
    page.on('will-navigate', event => event.preventDefault())
    const work = page.executeJavaScript(`(async () => {
${code}
;const result = await run(${JSON.stringify({ inputs, language })})
const text = typeof result === 'string' ? result : result?.text
if (typeof text !== 'string' || !text.trim()) throw new Error('The mini-app returned no text.')
return text.slice(0, 4000)
})().then(text => ({ text }), error => ({ error: String(error?.message ?? error).slice(0, 500) }))`) as Promise<{ text?: string; error?: string }>
    const result = await Promise.race([
      work,
      new Promise<{ error: string }>(resolve => {
        late = () => resolve({ error: 'It took too long.' })
        stop = () => resolve({ error: 'Stopped.' })
        signal.addEventListener('abort', stop)
        if (signal.aborted) stop()
        page.once('render-process-gone', () => resolve({ error: 'It stopped unexpectedly.' }))
      }),
    ])
    return result.error === undefined ? { ok: true, text: (result as { text: string }).text } : { ok: false, text: result.error }
  } catch {
    return { ok: false, text: 'The mini-app code could not start.' }
  } finally {
    watch.stop()
    signal.removeEventListener('abort', stop)
    rooms.delete(page)
    // Also ends code that never finishes.
    page.forcefullyCrashRenderer()
    room.destroy()
  }
}
