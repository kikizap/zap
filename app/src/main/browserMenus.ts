import { app, dialog, shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { existsSync } from 'node:fs'
import { labels } from '../core/folders'
import { choices, siteThings, type Rule, type SiteThing } from '../core/sites'
import type { TextKey } from '../core/catalog'
import type { Browser } from './browser'

type Say = (key: TextKey) => string
type Items = MenuItemConstructorOptions[]
const things: Record<SiteThing, TextKey> = { view: 'siteView', download: 'siteDownload', upload: 'siteUpload' }
const rules: Record<Rule, TextKey> = { allow: 'ruleAllow', ask: 'ruleAsk', block: 'ruleBlock' }
const marks = { saved: '✓', declined: '–', blocked: '–', failed: '✕', uploaded: '↑' } as const

/** What one site may do. */
export function siteItems(browser: Browser, say: Say, site: string): Items {
  if (!site) return [{ label: say('noSite'), enabled: false }]
  return [
    { label: site, enabled: false },
    ...siteThings.map(thing => ({
      label: say(things[thing]),
      submenu: choices[thing].map(rule => ({
        label: say(rules[rule]), type: 'radio' as const, checked: browser.rule(site, thing) === rule,
        click: () => browser.settings.setRule(site, thing, rule),
      })),
    })),
  ]
}

export function downloadItems(browser: Browser, say: Say, window?: BrowserWindow): Items {
  const { settings, downloads } = browser
  const folder = () => settings.downloadFolder(app.getPath('downloads'))
  const recent = downloads.kept.list.slice(0, 12)
  return [
    ...(recent.length ? [] : [{ label: say('noDownloads'), enabled: false }]),
    ...recent.map(({ name, site, result, path }) => ({
      label: `${marks[result]} ${name.length > 50 ? `${name.slice(0, 32)}…${name.slice(-14)}` : name} · ${site}`,
      // Only shows where the file is. Opening it is up to the user.
      enabled: !!path && existsSync(path), click: () => shell.showItemInFolder(path!),
    })),
    { type: 'separator' },
    { label: say('openDownloads'), click: () => void shell.openPath(folder()) },
    { label: say('chooseDownloads'), click: () => {
      const options = { defaultPath: folder(), properties: ['openDirectory' as const, 'createDirectory' as const] }
      void (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options)).then(({ filePaths: [folder] }) => { if (folder) settings.update({ folder }) })
    } },
    { label: say('askWhere'), type: 'checkbox', checked: settings.askWhere, click: () => settings.update({ askWhere: !settings.askWhere }) },
    { label: say('clearDownloads'), enabled: recent.length > 0, click: () => { downloads.kept.clear(); browser.refresh() } },
  ]
}

/** The folders Zap may use, and where their files may go without a question. */
export function folderItems(browser: Browser, say: Say): Items {
  const { settings } = browser, names = labels(settings.folders)
  return [
    ...(settings.folders.length ? [] : [{ label: say('noFolders'), enabled: false }]),
    ...settings.folders.map(({ path, sites }, index) => ({
      label: names[index]!, toolTip: path,
      submenu: [
        { label: say(sites.length ? 'folderSites' : 'folderNoSites'), enabled: false },
        ...sites.map(site => ({ label: site, type: 'checkbox' as const, checked: true, click: () => settings.forgetSite(path, site) })),
        { type: 'separator' as const },
        { label: say('openFolder'), click: () => void shell.openPath(path) },
        { label: say('removeFolder'), click: () => settings.unshare(path) },
      ],
    })),
    { type: 'separator' },
    { label: say('addFolder'), click: () => void browser.shareFolder() },
  ]
}

/** The browser's part of Zap's own menu. */
export function browserItems(browser: Browser, say: Say): Items {
  const sites = Object.keys(browser.settings.sites).sort().slice(0, 40)
  return [
    { label: say('openBrowser'), click: () => void browser.start() },
    { label: say('library'), click: () => browser.library.open() },
    { label: say('downloads'), submenu: downloadItems(browser, say) },
    { label: say('sharedFolders'), submenu: folderItems(browser, say) },
    { label: say('sitePermissions'), submenu: sites.length ? sites.map(site => ({ label: site, submenu: siteItems(browser, say, site).slice(1) })) : [{ label: say('noSites'), enabled: false }] },
    { type: 'separator' },
    { label: say('forgetSite'), click: () => void browser.forgetSite() },
    { label: say('clearBrowser'), click: () => void browser.clear() },
  ]
}
