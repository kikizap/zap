import { readFileSync, writeFileSync } from 'node:fs'
import type { Talk } from '../core/talks'

/** What was said stays on this computer, in a file that only the user can read. */
export function loadTalks(file: string): unknown {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return [] /* Nothing was said yet. */ }
}

export function saveTalks(file: string, talks: Talk[]) {
  try { writeFileSync(file, JSON.stringify(talks), { mode: 0o600 }) } catch (error) { console.error('Could not save the talks:', error) }
}
