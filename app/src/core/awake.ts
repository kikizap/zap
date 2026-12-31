export interface Wake {
  /** Zap is working on something. Waiting for the user's answer does not count. */
  working: boolean
  /** The user wants the computer awake for schedules, and one is coming up. */
  expecting: boolean
  onBattery: boolean
}

/** Work is always finished. Waiting for a schedule is worth it only while plugged in. */
export const staysAwake = ({ working, expecting, onBattery }: Wake) => working || (expecting && !onBattery)
