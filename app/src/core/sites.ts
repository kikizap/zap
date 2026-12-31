/** What the user can decide for each website. Seeing and uploading are about Zap. Downloads are about anything the site saves. */
export const siteThings = ['view', 'download', 'upload'] as const
export type SiteThing = (typeof siteThings)[number]
export type Rule = 'allow' | 'ask' | 'block'
export type SiteRules = Record<string, Partial<Record<SiteThing, Rule>>>

export const usual: Record<SiteThing, Rule> = { view: 'allow', download: 'ask', upload: 'ask' }

/** Uploads are asked about every time, so there is no "allow" for them. */
export const choices: Record<SiteThing, readonly Rule[]> = {
  view: ['allow', 'ask', 'block'], download: ['allow', 'ask', 'block'], upload: ['ask', 'block'],
}

export function siteOf(address: string): string {
  try {
    const url = new URL(address)
    return /^https?:$/.test(url.protocol) ? url.host.replace(/^www\./, '').replace(/\.$/, '') : ''
  } catch { return '' }
}

/** The closest setting wins. Limits also cover subdomains, but "allow" never spreads beyond the exact site. */
export function ruleFor(rules: SiteRules, site: string, thing: SiteThing): Rule {
  const own = Object.hasOwn(rules, site) ? rules[site]?.[thing] : undefined
  if (own) return own
  for (let parent = site; parent.includes('.');) {
    parent = parent.slice(parent.indexOf('.') + 1)
    const rule = Object.hasOwn(rules, parent) ? rules[parent]?.[thing] : undefined
    if (rule && rule !== 'allow') return rule
  }
  return usual[thing]
}

/** Returns new rules. Settings that match the usual ones are only kept where they override a parent site. */
export function withRule(rules: SiteRules, site: string, thing: SiteThing, rule: Rule): SiteRules {
  if (!site || !choices[thing].includes(rule)) return rules
  const { [thing]: _, ...others } = rules[site] ?? {}
  const next = { ...rules, [site]: others }
  if (ruleFor(next, site, thing) !== rule) next[site] = { ...others, [thing]: rule }
  if (!Object.keys(next[site]!).length) delete next[site]
  return next
}

/** Ignores anything damaged or unknown in a saved file. */
export function cleanRules(given: unknown): SiteRules {
  const rules: SiteRules = {}
  if (!given || typeof given !== 'object') return rules
  for (const [site, own] of Object.entries(given)) {
    if (!own || typeof own !== 'object' || siteOf(`https://${site}`) !== site) continue
    const kept = Object.fromEntries(siteThings.flatMap(thing => {
      const rule = (own as Record<string, unknown>)[thing] as Rule
      return choices[thing].includes(rule) ? [[thing, rule]] : []
    }))
    if (Object.keys(kept).length) rules[site] = kept
  }
  return rules
}

/** What an "always" answer covers. Written so that it can be told apart from the other things the user trusts. */
export const siteMemory = (thing: SiteThing, site: string) => `site ${thing} ${site}`
export function readSiteMemory(memory: string): { thing: SiteThing; site: string } | undefined {
  const [word, thing, site, ...rest] = memory.split(' ')
  return word === 'site' && site && !rest.length && siteThings.some(t => t === thing) ? { thing: thing as SiteThing, site } : undefined
}

/** Files that can run something when opened. These are asked about every time, even on a trusted site. */
const runs = /\.(app|dmg|pkg|mpkg|command|sh|zsh|tool|terminal|workflow|scpt|applescript|jar|py|exe|msi|msix|appx|bat|cmd|com|scr|ps1|vbs|js|jse|wsf|hta|lnk|url|webloc|inetloc|fileloc|reg|iso|img|mobileconfig|deb|rpm|appimage|zip|rar|7z|tar|gz|tgz)$/i
export const canRun = (name: string) => runs.test(name)

/** A name that is safe to save under and shows what it really is. */
export function safeName(name: string): string {
  const plain = (name.split(/[\\/]/).pop() ?? '')
    // Hidden characters can make "exe.pdf" out of "fdp.exe".
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/[<>:"|?*]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '')
  if (!plain || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(plain)) return `download${plain ? `-${plain}` : ''}`
  if (plain.length <= 120) return plain
  const end = /\.[^.]{1,12}$/.exec(plain)?.[0] ?? ''
  return plain.slice(0, 120 - end.length) + end
}

/** "a.pdf", then "a (2).pdf". */
export function numbered(name: string, count: number): string {
  if (count < 2) return name
  const end = /(\.tar)?\.[^.]+$/i.exec(name)?.[0] ?? ''
  return `${name.slice(0, name.length - end.length)} (${count})${end}`
}

export function sizeText(bytes: number): string {
  if (!(bytes > 0)) return ''
  const units = ['B', 'KB', 'MB', 'GB'], step = Math.min(Math.floor(Math.log10(bytes) / 3), 3)
  const amount = bytes / 1000 ** step
  return `${amount < 10 && step ? amount.toFixed(1) : Math.round(amount)} ${units[step]}`
}
