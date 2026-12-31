import type { Cookie, Cookies } from 'electron'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SignIns, toSet } from '../src/main/signIns'

const cookie = (change: Partial<Cookie>): Cookie =>
  ({ name: 'id', value: 'secret-value', domain: 'shop.example', hostOnly: true, path: '/', secure: true, httpOnly: true, session: true, sameSite: 'lax', ...change })

function jar(start: Cookie[] = []) {
  const set: object[] = []
  const cookies = Object.assign(new EventEmitter(), {
    get: async () => start, flushStore: async () => {},
    set: async (details: { name: string }) => { if (details.name === 'bad') throw new Error('refused'); set.push(details) },
  })
  return { set, cookies: () => cookies as unknown as Cookies }
}
const vault = { ready: () => true, lock: (text: string) => Buffer.from(Buffer.from(text).map(byte => byte ^ 90)), open: (data: Buffer) => Buffer.from(data.map(byte => byte ^ 90)).toString() }
const newFile = () => join(mkdtempSync(join(tmpdir(), 'zap-')), 'sign-ins')

it('brings back cookies that a site drops when the browser closes', async () => {
  const file = newFile(), before = jar([cookie({}), cookie({ name: 'bad' }), cookie({ name: 'wide', domain: '.shop.example', hostOnly: false }), cookie({ name: 'lasting', session: false })])
  const first = new SignIns(file, vault, before.cookies)
  await first.restore()
  await first.save()
  expect(readFileSync(file, 'latin1')).not.toContain('secret-value')
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)

  const after = jar()
  await new SignIns(file, vault, after.cookies).restore()
  expect(after.set).toMatchObject([{ name: 'id', url: 'https://shop.example/' }, { name: 'wide', domain: '.shop.example' }])
  expect(toSet(cookie({}))).not.toHaveProperty('domain')
})

it('never overwrites kept sign-ins before they are restored, and saves nothing without encryption', async () => {
  const file = newFile(), full = new SignIns(file, vault, jar([cookie({})]).cookies)
  await full.restore()
  await full.save()
  const size = statSync(file).size
  await new SignIns(file, vault, jar().cookies).save()
  expect(statSync(file).size).toBe(size)

  const open = newFile(), plain = new SignIns(open, { ...vault, ready: () => false }, jar([cookie({})]).cookies)
  await plain.restore()
  await plain.save()
  expect(() => statSync(open)).toThrow()
})
