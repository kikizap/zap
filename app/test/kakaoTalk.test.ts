import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deliver, sendKakao, signInKakao } from '../src/main/kakaoTalk'

const folder = mkdtempSync(join(tmpdir(), 'zap-talk-')), heard = join(folder, 'heard')
/** Stands in for the program that uses KakaoTalk. */
function helper(name: string, script: string) {
  const file = join(folder, name)
  writeFileSync(file, `#!/bin/sh\n${script}\n`)
  chmodSync(file, 0o755)
  return file
}
const { signal } = new AbortController()

describe.skipIf(process.platform === 'win32')('KakaoTalk', () => {
  it('passes on the name and the words without marks', async () => {
    expect(await sendKakao(helper('ok', `cat > "${heard}"; echo sent`), ' 장씨 ', '**1257회**\n\n- **A** 1, 2', signal)).toEqual({ ok: true, words: 'talkSent', unsure: false })
    expect(JSON.parse(readFileSync(heard, 'utf8'))).toEqual({ to: '장씨', text: '1257회\n\n• A 1, 2' })
  })
  it.each([['notFound', 'talkNotFound', false], ['draft', 'talkDraft', false], ['unsure', 'talkUnsure', true], ['something else', 'talkUnsure', true]])('%s', async (word, words, unsure) =>
    expect(await sendKakao(helper('no', `cat > /dev/null; echo "${word}"`), '', 'x', signal)).toEqual({ ok: false, words, unsure }))
  it('is not sure when it was cut off', async () => {
    const stop = new AbortController()
    const sent = sendKakao(helper('slow', 'sleep 5'), '', 'x', stop.signal)
    stop.abort()
    expect(await sent).toMatchObject({ ok: false, unsure: true })
    expect(await sendKakao(helper('slow', 'sleep 5'), '', 'x', signal, 50)).toMatchObject({ unsure: true })
  })
  it('says so when the program is not there', async () => {
    expect(existsSync('/nowhere/zap-kakao')).toBe(false)
    expect(await sendKakao('/nowhere/zap-kakao', '', 'x', signal)).toEqual({ ok: false, words: 'talkNoHelper', unsure: false })
  })

  /** KakaoTalk that is signed out until something in `opens` happened. */
  function talk(answer: string) {
    const home = mkdtempSync(join(folder, 'talk-')), jobs = join(home, 'jobs'), inside = join(home, 'in')
    const program = helper(`run-${home.slice(-6)}`, `job=$(cat); echo "$job" >> "${jobs}"\ncase "$job" in\n*password*) ${answer === 'signedIn' ? `touch "${inside}"; ` : ''}echo ${answer};;\n*) if [ -f "${inside}" ]; then echo sent; else echo signedOut; fi;;\nesac`)
    return { program, jobs: () => readFileSync(jobs, 'utf8').trim().split('\n').map(line => Object.keys(JSON.parse(line) as object).join()), enter: () => writeFileSync(inside, '') }
  }
  /** What Zap does with a saved account, as long as it has not been refused. */
  function saved(program: string) {
    const account = { refused: false }
    return { account, enter: async () => {
      if (account.refused) return 'accountRefused' as const
      const { ok, words, refused } = await signInKakao(program, 'me@example.com', 'made up', signal)
      account.refused = refused
      return ok ? 'ok' as const : refused ? 'accountRefused' as const : words
    } }
  }
  const none = async () => 'accountMissing' as const, nobody = () => Promise.resolve(false)
  const send = 'to,text', enter = 'user,password'

  it('signs in with the saved account and then sends', async () => {
    const app = talk('signedIn')
    expect(await deliver(app.program, '', 'x', signal, saved(app.program).enter, nobody)).toMatchObject({ ok: true, words: 'talkSent' })
    expect(app.jobs()).toEqual([send, enter, send])
  })
  it('tries a refused password only once', async () => {
    const app = talk('refused'), accounts = saved(app.program)
    for (let turn = 0; turn < 2; turn++) expect(await deliver(app.program, '', 'x', signal, accounts.enter, nobody)).toEqual({ ok: false, words: 'accountRefused', unsure: false })
    expect(accounts.account.refused).toBe(true)
    expect(app.jobs()).toEqual([send, enter, send])
  })
  it.each([['check', 'talkCheck'], ['page', 'talkPage'], ['nonsense', 'talkPage']])('leaves %s to the user, and the account stays', async (answer, words) => {
    const app = talk(answer), accounts = saved(app.program), asked: string[] = []
    expect(await deliver(app.program, '', 'x', signal, accounts.enter, why => { asked.push(why); app.enter(); return Promise.resolve(true) })).toMatchObject({ ok: true })
    expect(asked).toEqual([words])
    expect(accounts.account.refused).toBe(false)
  })
  it('lets the user sign in when no account is saved', async () => {
    const app = talk('signedIn')
    expect(await deliver(app.program, '', 'x', signal, none, nobody)).toEqual({ ok: false, words: 'talkSignedOut', unsure: false })
    expect(await deliver(app.program, '', 'x', signal, none, () => { app.enter(); return Promise.resolve(true) })).toMatchObject({ ok: true })
    expect(app.jobs()).toEqual([send, send, send])
  })
  it('does not sign in or send again when it is unsure', async () => {
    const seen = join(folder, 'seen'), program = helper('lost', `cat >> "${seen}"; echo unsure`)
    expect(await deliver(program, '', 'x', signal, saved(program).enter, () => Promise.resolve(true))).toMatchObject({ ok: false, unsure: true })
    expect(readFileSync(seen, 'utf8')).not.toContain('password')
  })
})
