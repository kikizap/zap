import { siteOf } from './sites'

/** A folder the user lets Zap use, and the sites that may get its files without a question. */
export interface SharedFolder { path: string; sites: string[] }

/** One file as an AI may know it: by the folder's name, never by its place on the computer. */
export interface SharedFile { id: string; path: string; folder: string; name: string; size: number; at: number }

const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean)

/** Folders that hold keys, settings or everything at once are too much to hand over. */
export function mayShare(path: string, home: string): boolean {
  const own = parts(path), its = parts(home)
  // The home folder, and everything above it.
  if (own.length <= its.length && own.every((part, index) => part.toLowerCase() === its[index]?.toLowerCase())) return false
  if (own.some(part => part.startsWith('.'))) return false
  const inHome = its.every((part, index) => part.toLowerCase() === own[index]?.toLowerCase())
  if (inHome) return !/^(library|appdata)$/i.test(own[its.length] ?? '')
  return !/^(system|library|private|usr|bin|sbin|etc|var|opt|cores|dev|applications|windows|program files.*|programdata)$/i.test(own[/^[a-z]:$/i.test(own[0] ?? '') ? 1 : 0] ?? '')
}

/** Two folders can have the same name. */
export function labels(folders: readonly { path: string }[]): string[] {
  const used = new Map<string, number>()
  return folders.map(({ path }) => {
    const name = (parts(path).at(-1) ?? path).normalize('NFC'), count = (used.get(name) ?? 0) + 1
    used.set(name, count)
    return count > 1 ? `${name} (${count})` : name
  })
}

/** Ignores anything damaged in a saved file. */
export function cleanFolders(given: unknown, home: string): SharedFolder[] {
  if (!Array.isArray(given)) return []
  return given.flatMap(item => typeof item?.path === 'string' && /^([\\/]|[a-z]:)/i.test(item.path) && mayShare(item.path, home)
    ? [{ path: item.path, sites: Array.isArray(item.sites) ? item.sites.filter((site: unknown) => typeof site === 'string' && siteOf(`https://${site}`) === site) : [] }] : []).slice(0, 20)
}

/** The first answer to "which file?": let Zap look in a folder. */
export const folderChoice = 'pick folder'

/** What an "always" answer covers: one folder and one site. */
export const folderMemory = (path: string, site: string) => `folder ${site} ${encodeURIComponent(path)}`
export function readFolderMemory(memory: string): { site: string; path: string } | undefined {
  const [word, site, path, ...rest] = memory.split(' ')
  if (word !== 'folder' || !site || !path || rest.length) return
  try { return { site, path: decodeURIComponent(path) } } catch { return }
}
