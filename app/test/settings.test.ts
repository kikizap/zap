import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { load } from '../src/main/settings'

const file = (settings?: unknown) => {
  const path = join(mkdtempSync(join(tmpdir(), 'zap-settings-')), 'settings.json')
  if (settings !== undefined) writeFileSync(path, typeof settings === 'string' ? settings : JSON.stringify(settings))
  return path
}

test.each([
  [['ko-KR', 'en-KR'], 'ko'], [['ko'], 'ko'], [['en-US', 'ko-KR'], 'en'], [['ja-JP'], 'en'], [['zh-Hans-CN'], 'en'], [['kok-IN'], 'en'], [[], 'en'],
])('the first launch on a computer set to %j is in %s', (system, language) => {
  expect(load(file(), system).language).toBe(language)
})

test('the language the user picked wins over the computer', () => {
  expect(load(file({ language: 'en' }), ['ko-KR']).language).toBe('en')
  expect(load(file({ language: 'ko' }), ['en-US']).language).toBe('ko')
})

test('damaged settings start over in the language of the computer', () => {
  expect(load(file('{'), ['ko-KR']).language).toBe('ko')
  expect(load(file({ language: 'fr' }), ['fr-FR']).language).toBe('en')
})
