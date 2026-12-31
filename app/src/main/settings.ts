import { readFileSync, writeFileSync } from 'node:fs'
import { brainNames, type Settings } from '../core/bridge'
import { computerModes, type ComputerMode } from '../core/apps'
import { languages, type Language } from '../core/catalog'
import { askings, type Asking } from '../core/consent'

export interface Saved extends Omit<Settings, 'brains'> {
  computer: ComputerMode
  asking: Asking
  /** What the user answered "always" to. */
  trusted: string[]
  corner?: { x: number; y: number }
  /** Keep the computer awake for schedules while it is plugged in. */
  stayAwake: boolean
}

/** Before the user picks a language: Korean where the computer's first language is Korean, English everywhere else. */
export const firstLanguage = (system: string[]): Language => (/^ko\b/i.test(system[0] ?? '') ? 'ko' : 'en')

/** Unknown or damaged values fall back to the defaults: the computer's language, using apps without asking. */
export function load(file: string, system: string[]): Saved {
  let saved: Partial<Saved> = {}
  try { saved = JSON.parse(readFileSync(file, 'utf8')) ?? {} } catch { /* First launch. */ }
  const { corner } = saved
  return {
    language: languages.find(l => l === saved.language) ?? firstLanguage(system),
    asking: askings.find(a => a === saved.asking) ?? 'needed',
    computer: computerModes.find(m => m === saved.computer) ?? 'auto',
    trusted: Array.isArray(saved.trusted) ? saved.trusted.filter(item => typeof item === 'string') : [],
    stayAwake: saved.stayAwake === true,
    brain: brainNames.find(b => b === saved.brain),
    corner: Number.isFinite(corner?.x) && Number.isFinite(corner?.y) ? corner : undefined,
  }
}

export function save(file: string, settings: Saved) {
  try { writeFileSync(file, JSON.stringify(settings, null, 2)) } catch (error) {
    console.error('Could not save settings:', error)
  }
}
