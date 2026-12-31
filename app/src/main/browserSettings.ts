import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { cleanFolders, folderChoice, mayShare, readFolderMemory, type SharedFolder } from '../core/folders'
import { cleanRules, readSiteMemory, ruleFor, withRule, type Rule, type SiteRules, type SiteThing } from '../core/sites'

/** Where downloads go and what each site may do. */
export class BrowserSettings {
  /** Unset means the computer's usual download folder. */
  folder?: string
  askWhere = false
  sites: SiteRules = {}
  /** Folders Zap may take files from and save into. */
  folders: SharedFolder[] = []

  /** The user would rather point to a folder than to a file. Read once, right after the answer. */
  private wantsFolder = false
  folderWanted() {
    const { wantsFolder } = this
    this.wantsFolder = false
    return wantsFolder
  }

  constructor(private file: string, private changed: () => void = () => {}) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) ?? {}
      this.folder = typeof saved.folder === 'string' && isAbsolute(saved.folder) ? saved.folder : undefined
      this.askWhere = saved.askWhere === true
      this.sites = cleanRules(saved.sites)
      this.folders = cleanFolders(saved.folders, homedir())
    } catch { /* First launch, or damaged. */ }
  }

  rule(site: string, thing: SiteThing): Rule { return ruleFor(this.sites, site, thing) }
  setRule(site: string, thing: SiteThing, rule: Rule) { this.update({ sites: withRule(this.sites, site, thing, rule) }) }

  /** The chosen folder, unless it is gone, for example on an unplugged drive. */
  downloadFolder(usual: string) {
    try { if (this.folder && statSync(this.folder).isDirectory()) return this.folder } catch { /* Gone. */ }
    return usual
  }

  /** Takes an "always" answer. False when it is about something else. */
  trust(memory: string): boolean {
    if (memory === folderChoice) return (this.wantsFolder = true)
    const folder = readFolderMemory(memory)
    if (folder) {
      this.update({ folders: this.folders.map(own => (own.path === folder.path && !own.sites.includes(folder.site) ? { ...own, sites: [...own.sites, folder.site] } : own)) })
      return true
    }
    const about = readSiteMemory(memory)
    if (about) this.setRule(about.site, about.thing, 'allow')
    return !!about
  }

  /** Returns where the folder really is, or nothing when it holds too much to hand over. */
  share(chosen: string): string | undefined {
    let path: string
    // A link could lead to a folder that must not be shared.
    try { path = realpathSync(chosen) } catch { return }
    if (!mayShare(path, homedir())) return
    if (!this.folders.some(own => own.path === path)) this.update({ folders: [...this.folders, { path, sites: [] }] })
    return path
  }
  unshare(path: string) { this.update({ folders: this.folders.filter(own => own.path !== path) }) }
  /** The site has to be asked about again. */
  forgetSite(path: string, site: string) {
    this.update({ folders: this.folders.map(own => (own.path === path ? { ...own, sites: own.sites.filter(its => its !== site) } : own)) })
  }
  mayUpload(path: string, site: string) { return !!site && this.folders.some(own => own.path === path && own.sites.includes(site)) }

  get trusts() { return this.folders.some(({ sites }) => sites.length > 0) || Object.values(this.sites).some(own => Object.values(own).includes('allow')) }

  /** Takes back what was allowed, and leaves limits in place. */
  distrust() {
    const sites = Object.fromEntries(Object.entries(this.sites).map(([site, own]) => [site, Object.fromEntries(Object.entries(own).filter(([, rule]) => rule !== 'allow'))]))
    this.update({ sites: cleanRules(sites), folders: this.folders.map(({ path }) => ({ path, sites: [] })) })
  }

  update(change: Partial<Pick<BrowserSettings, 'folder' | 'askWhere' | 'sites' | 'folders'>>) {
    Object.assign(this, change)
    const { folder, askWhere, sites, folders } = this
    try { writeFileSync(this.file, JSON.stringify({ folder, askWhere, sites, folders }, null, 2), { mode: 0o600 }) } catch (error) {
      console.error('Could not save browser settings:', error)
    }
    this.changed()
  }
}
