import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Stopwatch } from '../src/core/stopwatch'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const wait = (ms: number) => () => new Promise<void>(resolve => setTimeout(resolve, ms))

it('does not count waiting, even when waits overlap', async () => {
  const over = vi.fn(), watch = new Stopwatch(1000, 60_000, over)
  await vi.advanceTimersByTimeAsync(600)
  void watch.during(wait(5000))
  void watch.during(wait(8000))
  await vi.advanceTimersByTimeAsync(8000)
  await vi.advanceTimersByTimeAsync(399)
  expect(over).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(over).toHaveBeenCalledTimes(1)
})
it('ends in any case after the longest time, and only once', async () => {
  const over = vi.fn(), watch = new Stopwatch(1000, 3000, over)
  void watch.during(wait(10_000))
  await vi.advanceTimersByTimeAsync(3000)
  expect(over).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(over).toHaveBeenCalledTimes(1)
})
it('stays quiet once stopped, also after a late answer', async () => {
  const over = vi.fn(), watch = new Stopwatch(1000, 3000, over)
  void watch.during(wait(500))
  watch.stop()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(over).not.toHaveBeenCalled()
})
