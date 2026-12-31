/**
 * Turns the wheel into steps: one swipe, one step, 1 down or -1 up, and 0 for nothing yet.
 * A trackpad keeps sending after the fingers are gone, so what follows a step is ignored until it stops, turns round, or clearly speeds up again.
 * It goes by speed and not by the size of an event, since a busy computer sends fewer and bigger ones, or holds them back for a moment.
 */
export function swiper(): (time: number, delta: number) => number {
  const span = 60
  let sum = 0, last = -Infinity, since = 0, burst = 0
  let recent: { time: number; way: number; took: number }[] = []
  let step: { way: number; time: number; peak: number; low: number; faster: number } | undefined
  return (time, delta) => {
    const way = Math.sign(delta), rest = time - last
    if (!way) return 0
    last = time
    if (rest > 140) {
      since = time
      recent = []
      // Several events before a pause come from a trackpad, whose swipe may only be held up. A single one is a notch of a mouse wheel.
      if (!(step && burst > 2 && rest < 550)) { sum = burst = 0; step = undefined }
    }
    burst++
    recent = [...recent.filter(event => time - event.time < span), { time, way: Math.abs(delta), took: Math.min(rest, 600) }]
    if (step) {
      if (way !== step.way) { if (time - step.time < 120) return 0 }
      else {
        if (time - since < span) return 0
        const speed = recent.reduce((all, event) => all + event.way, 0) / Math.max(span, recent.reduce((all, event) => all + event.took, 0))
        step.peak = Math.max(step.peak, speed)
        if (speed < step.peak * .4) step.low = Math.min(step.low, speed)
        step.faster = speed > step.low * 3 + .8 ? step.faster + 1 : 0
        if (step.faster < 2 || time - step.time < 300) return 0
      }
      sum = 0
      step = undefined
    }
    sum = way === Math.sign(sum) ? sum + delta : delta
    if (Math.abs(sum) <= 24) return 0
    step = { way, time, peak: 0, low: Infinity, faster: 0 }
    sum = 0
    return way
  }
}
