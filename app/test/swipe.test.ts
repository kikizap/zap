import { expect, it } from 'vitest'
import { swiper } from '../src/core/swipe'

let seed = 7
const between = (from: number, to: number) => { seed = seed * 16807 % 2147483647; return from + seed / 2147483647 * (to - from) }
type Events = [time: number, delta: number][]
/** What a trackpad sends for a swipe. Each event holds the way gone since the one before, however late it comes. */
function swipe(from: number, peak: number, { way = 1, fade = 300, cut = Infinity, hold = Infinity, load = 0 } = {}): Events {
  const speed = (t: number) => t < 70 ? peak * t / 70 : t < 110 ? peak : peak * Math.exp(-(t - 110) / fade), out: Events = []
  for (let t = 0, was = 0, left = 0; ;) {
    t += between(7, 17) + (between(0, 1) < load ? between(10, 70) : 0)
    if (t > hold) { hold = Infinity; t += between(150, 400) }
    for (; was < t; was++) left += speed(was)
    if (t > cut || (t > 110 && speed(t) < .03)) return out
    const delta = Math.trunc(left)
    left -= delta
    if (delta) out.push([from + t, way * delta])
  }
}
const steps = (events: Events) => { const feed = swiper(); return events.reduce((all, [time, delta]) => all + feed(1000 + time, delta), 0) }
const strength = () => Math.exp(between(0, Math.log(16)))
const all = (make: () => Events) => new Set(Array.from({ length: 300 }, () => steps(make())))

it('moves one week for one swipe, weak or strong, up or down', () => {
  expect(all(() => swipe(0, strength(), { fade: between(200, 420) }))).toEqual(new Set([1]))
  expect(all(() => swipe(0, strength(), { way: -1 }))).toEqual(new Set([-1]))
})
it('still moves one week when the computer is busy or holds the swipe back', () => {
  expect(all(() => swipe(0, strength(), { load: .4 }))).toEqual(new Set([1]))
  expect(all(() => swipe(0, strength(), { hold: between(75, 1200) }))).toEqual(new Set([1]))
})
it('takes a second swipe, also while the first is dying out', () => {
  expect(all(() => { const first = swipe(0, strength()); return [...first, ...swipe(first.at(-1)![0] + between(560, 900), strength())] })).toEqual(new Set([2]))
  expect(all(() => { const cut = between(500, 800); return [...swipe(0, between(3, 8), { cut }), ...swipe(cut + between(10, 90), between(4, 10))] })).toEqual(new Set([2]))
  expect(all(() => { const cut = between(250, 700); return [...swipe(0, strength(), { cut }), ...swipe(cut + between(5, 90), strength(), { way: -1 })] })).toEqual(new Set([0]))
})
it('takes each notch of a mouse wheel, and leaves a mere touch alone', () => {
  expect(steps([[0, 100], [200, 100], [400, 100]])).toBe(3)
  expect(steps([[0, 1], [12, 2], [24, 3], [36, 2], [48, 1]])).toBe(0)
})
