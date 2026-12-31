import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Question } from '../src/core/bridge'
import { isReminderTool, Reminders } from '../src/main/reminders'

const milk = { id: 'a1', title: '우유 사기', notes: '', list: '할 일', due: '2026-12-31T09:00', done: false }
/** Stands in for the program that talks to Reminders. */
function start(answer: object | string = { ok: true, items: [milk], lists: ['할 일', '회사'] }, yes: (question: Question) => boolean = () => true) {
  const folder = mkdtempSync(join(tmpdir(), 'zap-reminders-')), program = join(folder, 'run'), jobs = join(folder, 'jobs')
  writeFileSync(program, `#!/bin/sh\ncat >> "${jobs}"; echo >> "${jobs}"\ncat <<'END'\n${typeof answer === 'string' ? answer : JSON.stringify(answer)}\nEND\n`)
  chmodSync(program, 0o755)
  const ask = vi.fn(async (question: Question) => yes(question))
  return { ask, reminders: new Reminders({ program: () => program, ask, say: key => key }), jobs: () => { try { return readFileSync(jobs, 'utf8').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>) } catch { return [] } } }
}
const { signal } = new AbortController()

describe.skipIf(process.platform === 'win32')('reminders', () => {
  it('finds and adds, after one question that can be remembered', async () => {
    const { reminders, ask, jobs } = start()
    expect((await reminders.call('reminders_find', { to: '2026-12-31' }, signal)).text).toContain('"우유 사기" due 2026-12-31T09:00 in 할 일')
    expect(await reminders.call('reminders_add', { title: '우유 사기', due: '2026-12-31T09:00' }, signal)).toMatchObject({ ok: true })
    expect(jobs()).toEqual([{ op: 'find', to: '2026-12-31' }, { op: 'add', title: '우유 사기', due: '2026-12-31T09:00' }])
    expect(ask.mock.calls.every(([question]) => question.remember === 'reminders')).toBe(true)
  })
  it('does nothing without a yes', async () => {
    const { reminders, jobs } = start(undefined, () => false)
    expect(await reminders.call('reminders_find', {}, signal)).toMatchObject({ ok: false })
    expect(jobs()).toEqual([])
  })
  it('names what it would delete and asks every time', async () => {
    const { reminders, ask, jobs } = start(undefined, question => question.doing === 'using')
    expect(await reminders.call('reminders_remove', { id: 'a1' }, signal)).toMatchObject({ ok: false })
    expect(ask.mock.calls[1]![0]).toMatchObject({ doing: 'acting', name: 'remindersRemove' })
    expect(ask.mock.calls[1]![0].remember).toBeUndefined()
    expect(jobs().map(({ op }) => op)).toEqual(['get'])
  })
  it('alerts with the first line as the title, without marks', async () => {
    const { reminders, ask, jobs } = start()
    expect(await reminders.alert('**1257회** 로또 5게임을 샀어요.\n\n- **A** 1, 2', undefined, signal)).toMatchObject({ ok: true })
    expect(jobs()).toEqual([{ op: 'alert', title: '1257회 로또 5게임을 샀어요.', notes: '• A 1, 2' }])
    expect(ask).not.toHaveBeenCalled()
  })
  it.each([[{ ok: false, why: 'permission' }, 'remindersPermission', false], [{ ok: false, why: 'failed' }, 'alertFailed', false], [{ ok: false, why: 'local' }, 'alertLocal', false], ['not JSON', 'alertUnsure', true]])('says why an alert failed: %j', async (answer, text, final) =>
    expect(await start(answer).reminders.alert('x', 5, signal)).toEqual({ ok: false, text, final }))
  it('knows its own tools', () => expect(['reminders_add', 'schedule_add'].map(isReminderTool)).toEqual([true, false]))
})
