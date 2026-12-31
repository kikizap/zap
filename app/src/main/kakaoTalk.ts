import { spawn } from 'node:child_process'
import { message } from '../core/format'
import type { TextKey } from '../core/catalog'

/** What native/kakao.swift can answer, and what the user hears about it. */
const answers = {
  sent: 'talkSent', permission: 'talkPermission', locked: 'talkLocked', missing: 'talkMissing', signedOut: 'talkSignedOut', notFound: 'talkNotFound',
  ambiguous: 'talkAmbiguous', chat: 'talkChat', draft: 'talkDraft', input: 'talkInput', unsure: 'talkUnsure',
  signedIn: 'talkSignedIn', refused: 'accountRefused', check: 'talkCheck', page: 'talkPage',
} as const satisfies Record<string, TextKey>

/** KakaoTalk folds longer ones away. */
const longest = 1000

export interface Sent { ok: boolean; words: TextKey; /** It may have gone out, so nobody may simply send it again. */ unsure: boolean }

/** Sends one message with the KakaoTalk app. */
export const sendKakao = (program: string, to: string, words: string, signal: AbortSignal, limit = 60_000) =>
  use(program, { to: to.trim(), text: message(words).slice(0, longest) }, 'talkSent', signal, limit)

/** Signs in to the KakaoTalk app. `refused`: the form was still there after the password went in, so it must not be tried again. */
export async function signInKakao(program: string, user: string, password: string, signal: AbortSignal): Promise<{ ok: boolean; words: TextKey; refused: boolean }> {
  const { ok, words, unsure } = await use(program, { user, password }, 'talkSignedIn', signal, 90_000)
  // Cut off while signing in, which says nothing about a message.
  return { ok, words: unsure ? 'talkPage' : words, refused: words === 'accountRefused' }
}

/**
 * Sends one message, and signs in first if KakaoTalk is signed out: with an account the user saved, or else by leaving it to them.
 * `enter` signs in once at most, and `handOver` is true once the user says they are done.
 */
export async function deliver(
  program: string, to: string, words: string, signal: AbortSignal, enter: () => Promise<TextKey | 'ok'>, handOver: (why: TextKey) => Promise<boolean>,
): Promise<Sent> {
  const sent = await sendKakao(program, to, words, signal)
  // Only this answer means for sure that nothing went out.
  if (sent.words !== 'talkSignedOut' || signal.aborted) return sent
  const entered = await enter()
  if (signal.aborted) return sent
  if (entered === 'ok') return sendKakao(program, to, words, signal)
  const why = entered === 'accountMissing' ? 'talkSignedOut' : entered
  return (await handOver(why)) && !signal.aborted ? sendKakao(program, to, words, signal) : { ok: false, words: why, unsure: false }
}

/** Runs the helper. What it gets goes in through a pipe, so it never shows up in a list of processes. */
function use(program: string, job: object, good: TextKey, signal: AbortSignal, limit: number): Promise<Sent> {
  return new Promise(resolve => {
    let out = '', over = false
    const done = (words: TextKey, unsure = false) => {
      if (over) return
      over = true
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      resolve({ ok: words === good, words, unsure })
    }
    const helper = spawn(program, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    // Cut off halfway, nobody knows how far it got.
    const stop = () => { helper.kill(); done('talkUnsure', true) }
    const timer = setTimeout(stop, limit)
    signal.addEventListener('abort', stop)
    helper.on('error', () => done('talkNoHelper'))
    helper.stdin.on('error', () => { /* It ended before it read everything. */ })
    helper.stdout.on('data', data => { out += String(data) })
    helper.stderr.on('data', data => console.error('KakaoTalk:', String(data).trim()))
    helper.on('close', () => {
      const word = out.trim(), known = Object.hasOwn(answers, word) ? answers[word as keyof typeof answers] : undefined
      done(known ?? 'talkUnsure', !known || word === 'unsure')
    })
    helper.stdin.end(JSON.stringify(job))
    if (signal.aborted) stop()
  })
}
