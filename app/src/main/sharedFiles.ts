import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { labels, type SharedFile, type SharedFolder } from '../core/folders'

const depth = 5, most = 3000
/** Things that look like one file but are folders full of others. */
const bundles = /\.(app|bundle|framework|photoslibrary|musiclibrary|tvlibrary|sparsebundle|pkg)$/i

/** The files in the folders the user shared. Nothing else can be named, because only what is listed here can be used. */
export class SharedFiles {
  constructor(private folders: () => readonly SharedFolder[]) {}

  get names() { return labels(this.folders()) }

  /** Newest first. */
  list(query = ''): SharedFile[] {
    const words = query.toLowerCase().normalize('NFC').split(/\s+/).filter(Boolean)
    const all = this.folders().flatMap((folder, index) => this.scan(folder.path, this.names[index]!))
    return all.filter(({ id }) => !words.length || words.some(word => id.toLowerCase().includes(word))).sort((a, b) => b.at - a.at)
  }

  /** Looks again every time, so a file that was swapped for a link in the meantime is not found. */
  find(id: string): SharedFile | undefined {
    const wanted = id.normalize('NFC').trim()
    return this.list().find(file => file.id === wanted)
  }

  /** A shared folder, or a folder inside one, by the name the AI knows. */
  place(name: string): { path: string; label: string } | undefined {
    const wanted = name.normalize('NFC').trim().replace(/\/+$/, '')
    for (const [index, folder] of this.folders().entries()) {
      const label = this.names[index]!
      if (wanted === label) {
        try { return lstatSync(realpathSync(folder.path)).isDirectory() ? { path: folder.path, label } : undefined } catch { return }
      }
      if (!wanted.startsWith(`${label}/`)) continue
      let path = folder.path
      // One step at a time through real folders only: no links, and nothing like "..".
      for (const part of wanted.slice(label.length + 1).split('/')) {
        const next = this.entries(path).find(entry => entry.isDirectory() && entry.name.normalize('NFC') === part)
        if (!next) return
        path = join(path, next.name)
      }
      return { path, label: wanted }
    }
  }

  private entries(path: string) {
    try { return readdirSync(path, { withFileTypes: true }).filter(entry => !entry.name.startsWith('.') && !bundles.test(entry.name)) } catch { return [] /* Gone, or not allowed. */ }
  }

  private scan(root: string, label: string): SharedFile[] {
    const found: SharedFile[] = [], open: { path: string; id: string; level: number }[] = [{ path: root, id: label, level: 0 }]
    let looked = 0
    for (let next = open.shift(); next && looked < most; next = open.shift()) {
      for (const entry of this.entries(next.path)) {
        if (++looked > most) break
        const path = join(next.path, entry.name), id = `${next.id}/${entry.name.normalize('NFC')}`
        if (entry.isDirectory()) { if (next.level < depth) open.push({ path, id, level: next.level + 1 }) }
        else if (entry.isFile()) {
          try {
            const { size, mtimeMs, nlink } = lstatSync(path)
            // A second name for a file elsewhere would let it out of a folder that was never shared.
            if (nlink === 1) found.push({ id, path, folder: root, name: entry.name.normalize('NFC'), size, at: mtimeMs })
          } catch { /* Gone already. */ }
        }
      }
    }
    return found
  }
}
