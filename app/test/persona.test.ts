import { expect, it } from 'vitest'
import { situation } from '../src/main/persona'

it('tells the AI the date on the user\'s computer', () => {
  const text = situation('ko', new Date(2026, 11, 29, 19, 5))
  expect(text).toContain('Tuesday, December 29, 2026')
  expect(text).toContain('7:05')
  expect(text).toContain('Korean')
})
