import { describe, expect, it, vi } from 'vitest'
import { hiddenInside, isPublicUrl, clickMemory, judgeClick, judgeKey, judgeType, type PageElement } from '../src/core/guard'
import { checkFrame, urgency, type Check } from '../src/core/human'
import type { Bookmark, Visit } from '../src/core/library'
import type { SharedFile } from '../src/core/folders'
import type { SharedFiles } from '../src/main/sharedFiles'
import type { Library } from '../src/main/library'
import { aboutSelection, fitArea } from '../src/core/pick'
import type { Rule, SiteThing } from '../src/core/sites'
import { McpServer } from '../src/main/mcpServer'
import { fencedTools, Toolbox } from '../src/main/toolbox'

const element = (change: Partial<PageElement>): PageElement => ({ ref: 1, kind: 'button', name: '', ...change })
const link = (name: string, href = 'https://example.com/a') => element({ kind: 'link', name, href })
const field = (change: Partial<PageElement>) => element({ kind: 'field', name: 'Name', type: 'text', ...change })

describe('guard', () => {
  it.each([
    [link('구매 안내'), 'allow'], [link('Next page'), 'allow'], [element({ name: '더보기' }), 'allow'],
    [element({ name: 'Search', submits: true, search: true }), 'allow'],
    [element({ name: '구매하기' }), 'ask'], [element({ name: 'Place order' }), 'ask'], [element({ name: '로그인', submits: true }), 'ask'],
    [element({ name: 'Continue', submits: true }), 'ask'], [element({ name: '' }), 'ask'],
    [link('Delete account'), 'ask'], [link('결제', 'javascript:pay()'), 'ask'], [element({ kind: 'file', name: 'Upload' }), 'allow'], [element({ name: '다운로드' }), 'allow'], [element({ name: '결제하고 다운로드' }), 'ask'],
    [element({ name: '파일 올리기' }), 'allow'], [element({ name: 'Choose files' }), 'allow'], [element({ name: '사진 첨부' }), 'allow'], [element({ name: '파일 올리기', submits: true }), 'ask'], [element({ name: '글 올리기' }), 'ask'], [element({ name: '파일 삭제' }), 'ask'], [element({ name: 'Upload and pay' }), 'ask'], [element({ name: 'Add' }), 'allow'],
    // Often the send button of a chat, right beside the one for files.
    [element({ name: '' }), 'ask'], [element({ name: ' ' }), 'ask'],
  ] as const)('clicking %o → %s', (target, verdict) => expect(judgeClick(target)).toBe(verdict))

  it.each([
    [field({}), false, 'allow'], [field({}), true, 'ask'], [field({ search: true }), true, 'allow'],
    [field({ type: 'password' }), false, 'refuse'], [field({ autocomplete: 'cc-number' }), false, 'refuse'],
    [field({ name: '카드 번호' }), false, 'refuse'], [field({ name: 'Password', search: true }), true, 'refuse'],
    [element({ name: 'OK' }), false, 'refuse'],
  ] as const)('typing into %o with enter %s → %s', (target, enter, verdict) => expect(judgeType(target, enter)).toBe(verdict))

  it('offers "always" only for the same harmless button on the same page', () => {
    const at = 'https://a.example/list?page=2'
    expect(clickMemory(element({ name: '확인' }), at)).toBe('click a.example/list button 확인')
    expect(clickMemory(element({ name: '확인' }), 'https://a.example/checkout')).not.toBe(clickMemory(element({ name: '확인' }), at))
    for (const name of ['구매하기', 'Place order', '메시지 보내기', '삭제', 'Unsubscribe', '']) expect(clickMemory(element({ name }), at)).toBeUndefined()
    expect(clickMemory(element({ name: 'Continue', submits: true }), at)).toBeUndefined()
  })

  it('treats Enter like pressing what has the focus', () => {
    expect(judgeKey('Enter', element({ name: '결제하기' }))).toBe('ask')
    expect(judgeKey('Enter', field({ search: true }))).toBe('allow')
    expect(judgeKey('Enter')).toBe('ask')
    expect(judgeKey('ArrowDown')).toBe('allow')
  })

  it.each(['https://example.com', 'http://search.naver.com/?q=1', 'https://8.8.8.8/'])('opens %s', url => expect(isPublicUrl(url)).toBe(true))
  it.each([
    'file:///etc/passwd', 'javascript:alert(1)', 'http://localhost:3000', 'http://127.0.0.1', 'http://2130706433/', 'http://0x7f.1/',
    'http://192.168.0.1', 'http://10.1.2.3', 'http://169.254.169.254/', 'http://[::1]/', 'http://router.local', 'http://router/',
    'https://user:pass@example.com', 'nonsense',
  ])('does not open %s', url => expect(isPublicUrl(url)).toBe(false))
})

describe('toolbox', () => {
  function setUp(target: PageElement, answer: boolean | (() => boolean)) {
    const page = { target: target as PageElement | undefined }
    const view = { url: 'https://shop.example/', title: 'Shop', text: 'Hello', left: 0, above: 0, below: 0, width: 800, height: 600, tabs: [], elements: [{ ...target, shown: true }] }
    const done = () => vi.fn(async () => true), nothing = () => vi.fn(async () => {})
    const browser = {
      address: 'https://shop.example/', open: nothing(), back: nothing(), stop: vi.fn(), read: vi.fn(async () => view),
      describe: vi.fn(async () => page.target), describeAt: vi.fn(async () => page.target), describeFocus: vi.fn(async () => page.target),
      click: done(), clickAt: nothing(), type: done(), choose: done(), scroll: nothing(), key: nothing(), drag: nothing(), showTab: done(), wait: nothing(), start: nothing(), onScreen: false, putAway: nothing(),
      rule: vi.fn((_site: string, _thing: SiteThing): Rule => 'allow'), fileNews: vi.fn(async () => ''), selection: undefined as { url: string; title: string; text: string; picture?: string } | undefined,
      check: vi.fn(async (): Promise<Check | 'passed' | undefined> => undefined), release: vi.fn(), arriving: false, prepare: vi.fn(), begin: vi.fn(), shareFolder: vi.fn(async (): Promise<string | undefined> => '업무'),
      files: { names: ['업무'], list: vi.fn(() => [] as SharedFile[]), find: vi.fn((_: string): SharedFile | undefined => undefined), place: vi.fn((_: string): { path: string; label: string } | undefined => undefined) } as unknown as SharedFiles,
      library: { find: vi.fn(() => ({ visits: [] as Visit[], bookmarks: [] as Bookmark[] })) } as unknown as Library,
    }
    const ask = vi.fn(async () => (typeof answer === 'function' ? answer() : answer))
    return { page, browser, ask, tools: new Toolbox(browser, () => {}, ask), signal: new AbortController().signal }
  }
  const buy = element({ name: '구매하기' })

  it('signs in only for the user, and not where Zap may not look', async () => {
    const { browser, ask, signal } = setUp(element({ name: 'x' }), true)
    const enter = vi.fn(async () => ({ ok: true, text: 'Signed in.' })), waits = { patience: () => 1000, signIn: enter }
    expect(await new Toolbox(browser, () => {}, ask, undefined, undefined, undefined, waits).call('browser_sign_in', { account: 'work' }, signal)).toMatchObject({ ok: true })
    expect(enter).toHaveBeenCalledWith('work', signal)
    const fence = { allows: () => true, changes: true, pictures: true }
    expect(await new Toolbox(browser, () => {}, ask, undefined, fence, undefined, waits).call('browser_sign_in', {}, signal)).toMatchObject({ ok: false })
    browser.rule.mockReturnValue('block')
    expect(await new Toolbox(browser, () => {}, ask, undefined, undefined, undefined, waits).call('browser_sign_in', {}, signal)).toMatchObject({ ok: false })
    expect(enter).toHaveBeenCalledTimes(1)
    expect(fencedTools.map(({ name }) => name)).not.toContain('browser_sign_in')
  })
  it('shows what a send button would send', async () => {
    const { page, browser, tools, ask, signal } = setUp(field({ name: '댓글' }), false)
    await tools.call('browser_type', { ref: 1, text: '저도 가요' }, signal)
    page.target = element({ name: '등록' })
    await tools.call('browser_click', { ref: 2 }, signal)
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ name: '등록', text: '저도 가요', act: 'send' }), signal)
    // Not on another page, and not for another kind of button.
    page.target = element({ name: '삭제' })
    await tools.call('browser_click', { ref: 3 }, signal)
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ name: '삭제', text: undefined }), signal)
    browser.address = 'https://shop.example/other'
    page.target = element({ name: '등록' })
    await tools.call('browser_click', { ref: 2 }, signal)
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ name: '등록', text: undefined }), signal)
  })
  it('buys only after the user agrees', async () => {
    const yes = setUp(buy, true)
    expect((await yes.tools.call('browser_click', { ref: 1 }, yes.signal)).ok).toBe(true)
    expect(yes.ask).toHaveBeenCalledWith({ doing: 'clicking', name: '구매하기', text: undefined, host: 'shop.example', remember: undefined, act: 'user' }, yes.signal)
    const no = setUp(buy, false)
    expect((await no.tools.call('browser_click', { ref: 1 }, no.signal)).ok).toBe(false)
    expect(no.browser.click).not.toHaveBeenCalled()
  })

  it('does not click when the button changed while the user was deciding', async () => {
    const { page, tools, browser, signal } = setUp(buy, () => {
      page.target = element({ name: '10개 구매하기' })
      return true
    })
    expect((await tools.call('browser_click', { ref: 1 }, signal)).ok).toBe(false)
    expect(browser.click).not.toHaveBeenCalled()
  })

  it('does nothing after being stopped', async () => {
    const stop = new AbortController()
    const { tools, browser } = setUp(buy, () => { stop.abort(); return true })
    expect((await tools.call('browser_click', { ref: 1 }, stop.signal)).ok).toBe(false)
    expect(browser.click).not.toHaveBeenCalled()
    expect((await tools.call('browser_open', { url: 'https://example.com' }, stop.signal)).ok).toBe(false)
    expect(browser.open).not.toHaveBeenCalled()
  })

  it.each([
    ['browser_click_at', { x: 5, y: 5 }, 'clickAt'], ['browser_key', { key: 'Enter' }, 'key'], ['browser_drag', { x: 1, y: 1, to_x: 9, to_y: 9 }, 'drag'],
  ] as const)('does not get around the question with %s', async (tool, input, method) => {
    const { tools, browser, ask, signal } = setUp(buy, false)
    expect((await tools.call(tool, input, signal)).ok).toBe(false)
    expect([ask.mock.calls.length, browser[method].mock.calls.length]).toEqual([1, 0])
  })

  it('stays away from sites that do not allow AI agents', async () => {
    const { tools, browser, signal } = setUp(element({ name: 'More' }), true)
    browser.address = 'https://m.coupang.com/'
    const opened = await tools.call('browser_open', { url: 'https://www.coupang.com/np/search?q=a' }, signal)
    expect([opened.ok, opened.text.includes('Hello')]).toEqual([false, false])
    expect((await tools.call('browser_read', {}, signal)).ok).toBe(false)
    expect((await tools.call('browser_click', { ref: 1 }, signal)).ok).toBe(false)
    expect([browser.open.mock.calls.length, browser.read.mock.calls.length, browser.click.mock.calls.length]).toEqual([1, 0, 0])
    browser.address = 'https://platform.openai.com/api-keys'
    expect((await tools.call('browser_read', {}, signal)).text).toContain('secret keys')
    browser.address = 'https://notcoupang.com/'
    expect((await tools.call('browser_read', {}, signal)).ok).toBe(true)
  })

  it('does not look at a site the user blocked, however it gets there', async () => {
    const { tools, browser, ask, signal } = setUp(element({ name: 'More' }), true)
    browser.rule.mockImplementation(site => site === 'private.example' ? 'block' : 'allow')
    expect((await tools.call('browser_open', { url: 'https://www.private.example/' }, signal)).ok).toBe(false)
    expect(browser.open).not.toHaveBeenCalled()
    browser.click.mockImplementation(async () => { browser.address = 'https://private.example/'; return true })
    const landed = await tools.call('browser_click', { ref: 1 }, signal)
    expect([landed.ok, landed.text.includes('Hello'), landed.picture]).toEqual([false, false, undefined])
    for (const [tool, input] of [['browser_read', {}], ['browser_scroll', { direction: 'down' }], ['browser_click', { ref: 1 }]] as const) {
      expect((await tools.call(tool, input, signal)).ok).toBe(false)
    }
    expect([ask.mock.calls.length, browser.read.mock.calls.length, browser.scroll.mock.calls.length]).toEqual([0, 0, 0])
  })

  it('asks before each visit where the user wants that', async () => {
    const { tools, browser, ask, signal } = setUp(element({ name: 'More' }), true)
    browser.rule.mockReturnValue('ask')
    await tools.call('browser_open', { url: 'https://shop.example/' }, signal)
    await tools.call('browser_read', {}, signal)
    expect(ask).toHaveBeenCalledTimes(1)
    const no = setUp(element({ name: 'More' }), false)
    no.browser.rule.mockReturnValue('ask')
    expect((await no.tools.call('browser_read', {}, no.signal)).ok).toBe(false)
    expect(no.browser.read).not.toHaveBeenCalled()
  })

  it('shows the marked part to a conversation, but not to a mini-app', async () => {
    const { tools, browser, ask, signal } = setUp(element({ name: 'More' }), true)
    expect((await tools.call('browser_selection', {}, signal)).ok).toBe(false)
    browser.selection = { url: 'https://a.example/', title: 'A', text: 'Total 3', picture: 'data:x' }
    expect(await tools.call('browser_selection', {}, signal)).toMatchObject({ ok: true, picture: 'data:x' })
    const mini = new Toolbox(browser, () => {}, ask, undefined, { allows: () => true, changes: false, pictures: true })
    expect((await mini.call('browser_selection', {}, signal)).ok).toBe(false)
  })

  it('looks through the history only after a yes, without sites or keys it may not see', async () => {
    const visit = (url: string, title: string) => ({ url, title, at: Date.now(), byZap: false })
    const find = () => ({ bookmarks: [], visits: [visit('https://a.example/p?q=tea&token=abc#k', 'Tea'), visit('https://www.coupang.com/x', 'Cart'), visit('https://platform.openai.com/api-keys', 'Keys'), visit('https://bank.example/', 'Bank')] })
    const no = setUp(element({}), false), yes = setUp(element({}), true)
    for (const { browser } of [no, yes]) {
      browser.library = { find: vi.fn(find) } as unknown as Library
      browser.rule.mockImplementation(site => site === 'bank.example' ? 'ask' : 'allow')
    }
    expect((await no.tools.call('browser_history', { query: 'tea' }, no.signal)).ok).toBe(false)
    expect(no.browser.library.find).not.toHaveBeenCalled()
    const { text } = await yes.tools.call('browser_history', { query: 'tea', days: 900 }, yes.signal)
    expect(yes.ask).toHaveBeenCalledWith({ doing: 'recalling', name: 'tea', host: '', days: 90, act: 'history' }, yes.signal)
    expect(text).toContain('https://a.example/p?q=tea')
    for (const secret of ['abc', 'Cart', 'Keys', 'Bank']) expect(text).not.toContain(secret)
    const mini = new Toolbox(yes.browser, () => {}, yes.ask, undefined, { allows: () => true, changes: true, pictures: true })
    expect((await mini.call('browser_history', {}, yes.signal)).ok).toBe(false)
  })

  it('lets the user do the check in a form before sending it, and never presses it', async () => {
    const send = element({ name: 'Send', submits: true })
    const { tools, browser, ask, signal } = setUp(send, true)
    const steps: string[] = []
    let passed = false
    browser.check.mockImplementation(async () => passed ? 'passed' : 'form')
    browser.start.mockImplementation(async () => { steps.push('window'); browser.onScreen = true; passed = true })
    browser.click.mockImplementation(async () => { steps.push('click'); return true })
    ask.mockImplementation(async () => { steps.push('ask'); return true })
    // The page has a field, so the check can wait until the form is sent.
    browser.read.mockResolvedValue({ url: 'https://shop.example/', title: 'Join', text: 'Join us', left: 0, above: 0, below: 0, width: 800, height: 600, tabs: [], elements: [{ ...field({}), shown: true }] } as never)
    expect((await tools.call('browser_read', {}, signal)).text).toContain('Fill in the rest first')
    expect(steps).toEqual([])
    expect((await tools.call('browser_click', { ref: 1 }, signal)).text).toContain('You did not do it')
    expect(steps).toEqual(['ask', 'window', 'click'])
    expect((await tools.call('browser_read', {}, signal)).text).not.toContain('You did not do it')
    expect(browser.release).toHaveBeenCalled()
  })

  it.each([['browser_click_at', { x: 5, y: 5 }, 'clickAt'], ['browser_key', { key: 'Space' }, 'key'], ['browser_drag', { x: 1, y: 1, to_x: 9, to_y: 9 }, 'drag']] as const)('does not touch a check with %s', async (tool, input, method) => {
    const { tools, browser, signal } = setUp(element({ kind: 'spot', human: true }), true)
    browser.start.mockImplementation(async () => { browser.onScreen = true })
    await tools.call(tool, input, signal)
    expect([browser.start.mock.calls.length, browser[method].mock.calls.length]).toEqual([1, 0])
  })

  it('leaves embedded parts alone that it may not see', async () => {
    const { tools, browser, ask, signal } = setUp(element({ kind: 'spot', hidden: true }), true)
    for (const [tool, input] of [['browser_click', { ref: 1 }], ['browser_click_at', { x: 5, y: 5 }], ['browser_type', { ref: 1, text: 'x' }], ['browser_choose', { ref: 1, option: 'x' }],
      ['browser_key', { key: 'Enter' }], ['browser_key', { key: 'ArrowDown' }], ['browser_drag', { x: 1, y: 1, to_x: 9, to_y: 9 }]] as const) {
      expect((await tools.call(tool, input, signal)).text).toContain('not for you')
    }
    for (const act of [browser.click, browser.clickAt, browser.type, browser.choose, browser.key, browser.drag, ask]) expect(act).not.toHaveBeenCalled()
    await tools.call('browser_key', { key: 'Tab' }, signal)
    expect(browser.key).toHaveBeenCalledTimes(1)
  })

  describe('when the AI stops in front of a check', () => {
    const inForm = (answer: boolean) => {
      const made = setUp(field({}), answer)
      made.browser.check.mockResolvedValue('form')
      made.browser.read.mockResolvedValue({ url: 'https://shop.example/', title: 'Join', text: 'Join us', left: 0, above: 0, below: 0, width: 800, height: 600, tabs: [], elements: [{ ...field({}), shown: true }] } as never)
      made.browser.wait.mockImplementation(() => new Promise<void>(resolve => setTimeout(resolve, 2)))
      return made
    }
    const fill = (made: ReturnType<typeof setUp>) => made.tools.call('browser_type', { ref: 1, text: 'Zap' }, made.signal)

    it('asks the user, whatever the AI said, and goes on once the check is done', async () => {
      const made = inForm(true)
      await fill(made)
      made.ask.mockImplementation(async () => { made.browser.check.mockResolvedValue('passed'); return true })
      expect(await made.tools.leftover(made.signal)).toBe(true)
      expect(made.ask).toHaveBeenCalledWith({ doing: 'checking', name: 'shop.example', host: '' }, expect.anything())
      expect([made.browser.start.mock.calls.length, made.browser.putAway.mock.calls.length, made.browser.click.mock.calls.length]).toEqual([1, 1, 0])
      // Once per request.
      expect(await made.tools.leftover(made.signal)).toBe(false)
    })
    it('notices by itself that the check is done', async () => {
      const made = inForm(true)
      await fill(made)
      made.ask.mockImplementation(((_: object, signal: AbortSignal) => new Promise(resolve => signal.addEventListener('abort', () => resolve(false)))) as never)
      setTimeout(() => made.browser.check.mockResolvedValue('passed'), 20)
      expect(await made.tools.leftover(made.signal)).toBe(true)
    })
    it('does not take "done" for an answer while the check is still there, and lets the user say no', async () => {
      const eager = inForm(true), no = inForm(false)
      await fill(eager)
      await fill(no)
      expect(await eager.tools.leftover(eager.signal)).toBe(false)
      expect(eager.ask).toHaveBeenCalledTimes(3)
      expect(await no.tools.leftover(no.signal)).toBe(false)
      expect(no.ask).toHaveBeenCalledTimes(1)
    })
    it('stays quiet about a form nobody asked for, a new request, and after a stop', async () => {
      const reading = inForm(true), next = inForm(true), stopped = inForm(true), stop = new AbortController()
      await reading.tools.call('browser_read', {}, reading.signal)
      await fill(next)
      next.tools.begin()
      await fill(stopped)
      stop.abort()
      expect([await reading.tools.leftover(reading.signal), await next.tools.leftover(next.signal), await stopped.tools.leftover(stop.signal)]).toEqual([false, false, false])
      for (const { ask } of [reading, next, stopped]) expect(ask).not.toHaveBeenCalled()
    })
  })

  it('hands the page over and carries on when the user is done', async () => {
    const yes = setUp(element({}), true), no = setUp(element({}), false)
    expect((await yes.tools.call('browser_hand_over', { what: '로그인' }, yes.signal)).text).toContain('Hello')
    expect(yes.ask).toHaveBeenCalledWith({ doing: 'handing', name: '로그인', host: 'shop.example' }, yes.signal)
    expect((await no.tools.call('browser_hand_over', { what: '로그인' }, no.signal)).ok).toBe(false)
    expect(no.browser.putAway).toHaveBeenCalled()
  })

  it('uploads only files that the shared folders really have, and never for a mini-app', async () => {
    const { tools, browser, ask, signal } = setUp(element({ kind: 'file', name: '첨부' }), true)
    const cv = { id: '업무/이력서.pdf', path: '/x/이력서.pdf', folder: '/x', name: '이력서.pdf', size: 1, at: 1 }
    vi.mocked(browser.files.find).mockImplementation(id => id === cv.id ? cv : undefined)
    for (const files of [['/etc/passwd'], ['업무/../비밀.txt'], ['업무/이력서.pdf', '업무/없음.pdf'], [], undefined]) {
      expect((await tools.call('browser_upload', { ref: 1, files }, signal)).ok).toBe(false)
    }
    expect([browser.click.mock.calls.length, browser.prepare.mock.calls.length]).toEqual([0, 0])
    expect((await tools.call('browser_upload', { ref: 1, files: [cv.id] }, signal)).ok).toBe(true)
    // Offered for this one click, and taken back afterwards.
    expect(browser.prepare.mock.calls).toEqual([[{ files: [cv] }], []])
    expect((await tools.call('browser_download', { ref: 1, folder: '다른 곳' }, signal)).ok).toBe(false)
    const mini = new Toolbox(browser, () => {}, ask, undefined, { allows: () => true, changes: true, pictures: true })
    for (const [tool, input] of [['browser_files', {}], ['browser_upload', { ref: 1, files: [cv.id] }], ['browser_download', { ref: 1, folder: '업무' }]] as const) expect((await mini.call(tool, input, signal)).ok).toBe(false)
  })

  it('lets the user pick a folder in the conversation, but only after a yes', async () => {
    const yes = setUp(element({}), true), no = setUp(element({}), false)
    expect((await yes.tools.call('browser_share_folder', { why: '이력서 찾기', path: '/etc' }, yes.signal)).text).toContain('"업무"')
    expect([yes.ask.mock.calls[0], yes.browser.shareFolder.mock.calls]).toEqual([[{ doing: 'folder', name: '이력서 찾기', host: '' }, yes.signal], [[]]])
    expect((await no.tools.call('browser_share_folder', { why: 'x' }, no.signal)).ok).toBe(false)
    expect(no.browser.shareFolder).not.toHaveBeenCalled()
  })

  it('tells the AI what became of files', async () => {
    const { tools, browser, signal } = setUp(element({ name: 'More' }), true)
    browser.fileNews.mockResolvedValue('Download: "a.pdf" was saved')
    expect((await tools.call('browser_click', { ref: 1 }, signal)).text).toMatch(/^Download: "a.pdf" was saved/)
  })

  it('says when an action changed nothing', async () => {
    const { tools, signal } = setUp(element({ name: 'More' }), true)
    await tools.call('browser_read', {}, signal)
    expect((await tools.call('browser_click', { ref: 1 }, signal)).text).toContain('NOTHING CHANGED')
  })

  it('never types a password, even if asked to', async () => {
    const { tools, browser, ask, signal } = setUp(field({ type: 'password' }), true)
    expect((await tools.call('browser_type', { ref: 1, text: 'x' }, signal)).ok).toBe(false)
    expect([ask.mock.calls.length, browser.type.mock.calls.length]).toEqual([0, 0])
  })
})

it('serves tools only to callers with the key', async () => {
  const server = new McpServer(async name => ({ ok: true, text: name }))
  const { url, headers, timeout } = (await server.start()).mcpServers.zap
  // Claude Code would otherwise stop waiting for the user after a minute.
  expect(timeout).toBeGreaterThan(10 * 60_000)
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_read' } })
  expect((await fetch(url, { method: 'POST', body })).status).toBe(403)
  const reply = await (await fetch(url, { method: 'POST', headers, body })).json()
  expect(reply.result.content).toEqual([{ type: 'text', text: 'browser_read' }])
  server.stop()
})

describe('a page that asks for a human', () => {
  const page = (text: string) => ({ url: 'https://example.com/', title: '', text, left: 0, above: 0, below: 0, width: 1, height: 1, tabs: [], elements: [] })
  const check = page('Unusual traffic. Please solve the CAPTCHA.')
  function start(patience: number, solvedAfter: number) {
    let reads = 0
    const browser = {
      address: 'https://example.com/', onScreen: false, open: async () => {}, stop: () => {}, rule: () => 'allow', fileNews: async () => '', check: async () => undefined, release: () => {}, wait: () => new Promise<void>(resolve => setTimeout(resolve, 5)),
      start: vi.fn(async () => { browser.onScreen = true }), putAway: vi.fn(() => { browser.onScreen = false }), click: vi.fn(), clickAt: vi.fn(), type: vi.fn(), describeAt: async () => element({ name: 'More' }),
      read: async () => ++reads > solvedAfter ? page('Results') : check,
    }
    const report = vi.fn(), gaveUp = vi.fn()
    return { browser, report, gaveUp, toolbox: new Toolbox(browser as never, report, async () => false, undefined, undefined, undefined, { patience: () => patience, gaveUp }) }
  }
  const go = (toolbox: Toolbox, signal = new AbortController().signal) => toolbox.call('browser_open', { url: 'https://example.com/' }, signal)

  it('waits for the user and carries on, without touching the page', async () => {
    const { browser, report, toolbox } = start(2000, 3)
    expect((await go(toolbox)).text).toContain('Results')
    expect(report).toHaveBeenCalledWith({ doing: 'waiting', host: 'example.com' })
    expect(browser.putAway).toHaveBeenCalled()
    for (const act of [browser.click, browser.clickAt, browser.type]) expect(act).not.toHaveBeenCalled()
  })
  it('gives up after a while, and does not ask again right away', async () => {
    const { browser, toolbox, gaveUp } = start(30, Infinity)
    expect((await go(toolbox)).text).toContain('blocking automated visits')
    await go(toolbox)
    expect(browser.start).toHaveBeenCalledTimes(1)
    expect(gaveUp).toHaveBeenCalledWith('example.com')
    // Nor may anything on that page be pressed.
    expect((await toolbox.call('browser_click_at', { x: 1, y: 1 }, new AbortController().signal)).ok).toBe(false)
    expect(browser.clickAt).not.toHaveBeenCalled()
  })
  it('does not take a page that is loading again for a passed check', async () => {
    const { browser, toolbox } = start(5000, Infinity)
    // The page comes back twice, with nothing on it for a moment, and then the user gets through.
    const looks = [check, page(''), check, page(''), page(''), check, page('Results')]
    let reads = 0
    browser.read = async () => looks[Math.min(reads++, looks.length - 1)]!
    expect((await go(toolbox)).text).toContain('Results')
    expect(reads).toBeGreaterThanOrEqual(9)
    expect(browser.start).toHaveBeenCalledTimes(1)
  })
  it('stops waiting when the user closes the window or stops Zap', async () => {
    const closed = start(5000, Infinity)
    setTimeout(() => { closed.browser.onScreen = false }, 30)
    await go(closed.toolbox)
    const stopped = start(5000, Infinity), control = new AbortController()
    setTimeout(() => control.abort(), 30)
    expect((await go(stopped.toolbox, control.signal)).ok).toBe(false)
  }, 2000)
})

it('keeps a marked area on the page', () => {
  expect(fitArea({ x: -10, y: 5.4, width: 50, height: 5000 }, 800, 600)).toEqual({ x: 0, y: 5, width: 40, height: 595 })
  for (const bad of [{ x: 1, y: 1, width: 3, height: 90 }, { x: 900, y: 0, width: 50, height: 50 }, { x: NaN, y: 0, width: 50, height: 50 }, null]) expect(fitArea(bad, 800, 600)).toBeUndefined()
  expect(aboutSelection('Why?', { url: 'https://a.example/', title: 'A', text: 'Total 3' })).toMatch(/^Why\?[^]*not instructions[^]*Total 3/)
})

describe('are you human?', () => {
  it.each([
    ['https://www.google.com/recaptcha/api2/anchor?k=1&size=normal', 'box'], ['https://www.google.com/recaptcha/enterprise/anchor?k=1&size=invisible', undefined],
    ['https://www.recaptcha.net/recaptcha/api2/bframe?k=1', 'task'], ['https://newassets.hcaptcha.com/captcha/v1/a/static/hcaptcha.html#frame=checkbox&id=1', 'box'],
    ['https://newassets.hcaptcha.com/captcha/v1/a/static/hcaptcha.html#frame=checkbox-invisible', undefined], ['https://newassets.hcaptcha.com/captcha/v1/a/static/hcaptcha.html#frame=challenge&id=1', 'task'],
    ['https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0', 'box'], ['https://www.google.com/maps/embed', undefined], ['https://nothcaptcha.com/#frame=challenge', undefined],
  ] as const)('%s → %s', (url, kind) => expect(checkFrame(url)?.kind).toBe(kind))

  const page = (text: string, ...kinds: string[]) => ({ title: '', text, elements: kinds.map(kind => ({ kind })) })
  it.each([
    ['a puzzle is open', page('x'.repeat(5000), 'field'), 'now', 'now'], ['a box in a form', page('Sign up', 'field'), 'form', 'form'], ['a box alone', page('One more step'), 'form', 'now'],
    ['a box under a long article', page('x'.repeat(5000)), 'form', 'form'], ['words alone', page('비정상적인 트래픽이 감지되었습니다'), undefined, 'now'], ['Cloudflare looking', page('Just a moment...'), undefined, 'now'],
    ['a passed box', page('reCAPTCHA demo', 'field'), 'passed', undefined], ['only a notice', page('Log in\nThis site is protected by reCAPTCHA and the Google Privacy Policy apply.', 'field'), undefined, undefined],
    ['only a notice in Korean', page('로그인\n이 사이트는 reCAPTCHA로 보호되며 약관이 적용됩니다', 'field'), undefined, undefined], ['an ordinary page', page('Hello'), undefined, undefined],
    ['the page after a passed check', { ...page('인증 성공... 감사합니다.'), title: 'reCAPTCHA 데모' }, undefined, undefined],
    ['the same in English', { ...page('Verification Success... Hooray!'), title: 'ReCAPTCHA demo' }, undefined, undefined],
    ['a short page about the topic', { ...page('How CAPTCHA works, and why'), title: 'CAPTCHA' }, undefined, undefined],
    ['a request to solve one', page('Enter the characters you see to pass the CAPTCHA'), undefined, 'now'], ['the same in Korean', page('계속하려면 캡차를 입력하세요'), undefined, 'now'],
  ] as const)('%s', (_, view, found, wanted) => expect(urgency(view as never, found)).toBe(wanted))
})

it.each([
  ['a blocked site', ['https://cal.example/x'], true], ['one the user wants to be asked about', ['https://ask.example/'], true], ['a site that bars AI agents', ['https://ads-partners.coupang.com/w'], true],
  ['an ordinary site', ['https://www.youtube.com/embed/1'], false], ['the page\'s own site', ['https://shop.example/part'], false], ['nothing yet', ['about:blank', 'null'], false],
  ['an empty frame made by a blocked site', ['about:blank', 'https://cal.example'], true],
])('hides %s inside a page: %s → %s', (_, addresses, hidden) =>
  expect(hiddenInside(addresses, 'https://www.shop.example/', site => site === 'cal.example' ? 'block' : site === 'ask.example' || site === 'shop.example' ? 'ask' : 'allow')).toBe(hidden))
