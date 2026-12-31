import { expect, it } from 'vitest'
import { staysAwake } from '../src/core/awake'

it.each([
  ['working on battery', { working: true, expecting: false, onBattery: true }, true],
  ['a schedule while plugged in', { working: false, expecting: true, onBattery: false }, true],
  ['a schedule on battery', { working: false, expecting: true, onBattery: true }, false],
  ['nothing to do', { working: false, expecting: false, onBattery: false }, false],
])('keeps the computer awake only when it is worth it: %s', (_, wake, stays) => expect(staysAwake(wake)).toBe(stays))
