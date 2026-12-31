import { isPublicUrl, whyNoAgents } from './guard'
import { languages, type Language } from './catalog'

/** How a mini-app does its work: its own code, an AI following SKILL.md, simply opening something, or sending a message to the user. */
export const runKinds = ['code', 'guide', 'open', 'send'] as const
export type Text = Record<'en', string> & Partial<Record<Language, string>>

export interface MiniInput {
  name: string
  label: Text
  type: 'text' | 'number' | 'choice'
  options?: string[]
  /** What the options are called, where they do not speak for themselves. */
  names?: Record<string, Text>
  required?: boolean
}

/** miniapp.json. It only asks for access. Zap is what enforces it. */
export interface Manifest {
  version: string
  title: Text
  summary: Text
  runs: (typeof runKinds)[number]
  /** Websites it may use, including their subdomains. */
  sites?: string[]
  /** Mac apps it may use, by bundle id. */
  apps?: { id: string; name: string }[]
  /** For `open`: a web address or one of `apps`. */
  opens?: { url: string } | { app: string }
  /** Inputs that make it stop before anything lasting. Zap then holds back every button that buys or sends. */
  practice?: Record<string, string>
  /** Works in the user's name on its sites, with the sign-ins of Zap's browser. Without it, it is nobody there. */
  signedIn?: boolean
  /** Where Zap may sign in with the account the user saved for this mini-app. The code only asks for it. */
  signIn?: string
  /** For `send`: the service that carries the message. */
  via?: 'kakaotalk' | 'reminders'
  /** May press buttons with a lasting effect. Zap still asks the user every time. */
  changes?: boolean
  /** Looks at what is already done before it changes anything, so trying again cannot do it twice. */
  repeatable?: boolean
  /** The most it can do in one round, in words for the user. Needed before it may work without asking. */
  limit?: Text
  inputs?: MiniInput[]
  /** What is known about whether each service allows automation. */
  automation?: string
}

export interface MiniApp {
  id: string
  description: string
  guide: string
  manifest: Manifest
  code?: string
  /** Changes whenever any file does, so approval never carries over to different contents. */
  hash: string
  builtIn: boolean
}

export type MiniKind = 'open' | 'web' | 'app' | 'message'
export const kindOf = ({ runs, apps }: Manifest): MiniKind => (runs === 'open' ? 'open' : runs === 'send' ? 'message' : apps?.length ? 'app' : 'web')

export const local = (text: Text, language: Language) => text[language] ?? text.en

export class MiniAppError extends Error {}
const fail = (message: string): never => { throw new MiniAppError(message) }

/** Reads the name, description and instructions of a SKILL.md, following agentskills.io. */
export function parseSkill(source: string, folder: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source)
  if (!match) return fail('SKILL.md needs a header between --- lines.')
  const field = (name: string) => {
    const line = new RegExp(`^${name}:[ \\t]*(.+)$`, 'm').exec(match[1]!)?.[1]?.trim() ?? ''
    if (/^[>|]/.test(line)) fail(`Write ${name} in SKILL.md on one line.`)
    return line.replace(/^(["'])(.*)\1$/, '$2')
  }
  const name = field('name'), description = field('description')
  if (name.length > 64 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) fail('The name in SKILL.md may only use lowercase letters, numbers and single hyphens.')
  if (name !== folder) fail(`The folder has to be called "${name}", like the name in SKILL.md.`)
  if (!description || description.length > 1024) fail('SKILL.md needs a description of up to 1024 characters.')
  return { name, description, guide: match[2]!.trim() }
}

type Fields = Record<string, unknown>
const isObject = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value)

function onlyKeys(value: unknown, keys: string[], where: string): Fields {
  if (!isObject(value)) return fail(`${where} has to be an object.`)
  // A misspelled permission must not pass unnoticed.
  const extra = Object.keys(value).find(key => !keys.includes(key))
  if (extra) fail(`${where} has an unknown entry: ${extra}`)
  return value
}

function text(value: unknown, where: string, limit: number): Text {
  const fields = onlyKeys(value, [...languages], where)
  if (typeof fields.en !== 'string' || !fields.en.trim()) fail(`${where} needs English text (en).`)
  for (const words of Object.values(fields)) if (typeof words !== 'string' || words.length > limit) fail(`${where} is too long.`)
  return fields as Text
}

const list = (value: unknown, where: string, limit: number): unknown[] =>
  value === undefined ? [] : Array.isArray(value) && value.length <= limit ? value : fail(`${where} has to be a list of up to ${limit}.`)

export function parseManifest(source: string): Manifest {
  let raw: unknown
  try { raw = JSON.parse(source) } catch { return fail('miniapp.json is not valid JSON.') }
  const m = onlyKeys(raw, ['version', 'title', 'summary', 'runs', 'sites', 'apps', 'opens', 'practice', 'signedIn', 'signIn', 'via', 'changes', 'repeatable', 'limit', 'inputs', 'automation'], 'miniapp.json')
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version)) fail('version has to look like 1.0.0.')
  if (!runKinds.includes(m.runs as never)) fail(`runs has to be one of: ${runKinds.join(', ')}.`)
  if (m.changes !== undefined && typeof m.changes !== 'boolean') fail('changes has to be true or false.')
  if (m.repeatable !== undefined && typeof m.repeatable !== 'boolean') fail('repeatable has to be true or false.')
  if (m.automation !== undefined && (typeof m.automation !== 'string' || m.automation.length > 1000)) fail('automation has to be text.')

  const sites = list(m.sites, 'sites', 10).map(site => {
    if (typeof site !== 'string' || !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(site) || !isPublicUrl(`https://${site}`)) return fail(`Not a website name: ${String(site)}`)
    if (whyNoAgents(`https://${site}`)) return fail(`${site} does not allow AI agents or shows secrets, so mini-apps cannot use it.`)
    return site
  })
  const apps = list(m.apps, 'apps', 5).map(value => {
    const app = onlyKeys(value, ['id', 'name'], 'apps')
    if (typeof app.id !== 'string' || !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(app.id) || typeof app.name !== 'string' || !app.name.trim()) fail('Each app needs a bundle id and a name.')
    return app as { id: string; name: string }
  })
  const names = new Set<string>()
  const inputs = list(m.inputs, 'inputs', 10).map(value => {
    const input = onlyKeys(value, ['name', 'label', 'type', 'options', 'names', 'required'], 'inputs')
    if (typeof input.name !== 'string' || !/^[a-z][A-Za-z0-9]{0,30}$/.test(input.name) || names.has(input.name)) fail('Each input needs its own simple name.')
    names.add(input.name as string)
    if (!['text', 'number', 'choice'].includes(input.type as string)) fail('An input is text, number or choice.')
    const options = list(input.options, 'options', 30)
    if ((input.type === 'choice') !== options.length > 0 || options.some(option => typeof option !== 'string')) fail('Only choice inputs have options, and they need some.')
    const called = input.names === undefined ? undefined : Object.fromEntries(Object.entries(onlyKeys(input.names, options as string[], 'names')).map(([option, words]) => [option, text(words, 'names', 60)]))
    return { ...input, names: called, label: text(input.label, 'label', 100) } as MiniInput
  })

  if (m.signedIn !== undefined && (typeof m.signedIn !== 'boolean' || !sites.length)) fail('signedIn is true or false, for mini-apps with sites.')
  if (m.signIn !== undefined && !(typeof m.signIn === 'string' && (m.runs === 'code' ? withinSites(m.signIn, sites) : m.via === 'kakaotalk' && m.signIn === 'app:com.kakao.KakaoTalkMac'))) fail('signIn is an address on one of the sites for code, or the app that a message goes through.')
  const practice = m.practice === undefined ? undefined : onlyKeys(m.practice, [...names], 'practice') as Record<string, string>
  if (practice && (m.runs !== 'code' || Object.entries(practice).some(([name, value]) => !inputs.find(input => input.name === name)?.options?.includes(value)))) fail('practice has to name options of choices, for code only.')
  let opens: Manifest['opens']
  if (m.runs === 'open') {
    const target = onlyKeys(m.opens, ['url', 'app'], 'opens')
    if (typeof target.url === 'string' && isPublicUrl(target.url)) opens = { url: target.url }
    else if (typeof target.app === 'string' && apps.some(app => app.id === target.app)) opens = { app: target.app }
    else fail('opens needs a public web address, or an app that is listed in apps.')
  } else {
    if (m.opens !== undefined) fail('Only mini-apps that run "open" have opens.')
    if (m.runs === 'code' && (!sites.length || apps.length)) fail('Code can use websites, and has to name them. It cannot use apps yet.')
    if ((m.runs === 'send') !== (m.via === 'kakaotalk' || m.via === 'reminders')) fail('A mini-app that sends has via: "kakaotalk" or "reminders", and no other has via.')
    if (m.runs === 'send' && (sites.length || apps.length || m.changes || !names.has('message'))) fail('A mini-app that sends has a message input, and no sites or apps.')
    if (m.runs === 'guide' && !sites.length && !apps.length) fail('A guide has to name the websites or apps it uses.')
  }
  return {
    version: m.version as string, title: text(m.title, 'title', 60), summary: text(m.summary, 'summary', 200), runs: m.runs as Manifest['runs'],
    sites, apps, opens, practice, signedIn: m.signedIn === true || (m.signIn !== undefined && sites.length > 0), signIn: m.signIn as string | undefined, via: m.via as Manifest['via'], changes: m.changes === true, repeatable: m.repeatable === true,
    limit: m.limit === undefined ? undefined : text(m.limit, 'limit', 100), inputs, automation: m.automation as string | undefined,
  }
}

/** Whether words name a certain day. AIs tend to write today's date into steps that are meant for every day. */
export function namesDay(words: string, day: Date): boolean {
  const y = day.getFullYear(), m = day.getMonth() + 1, d = day.getDate(), month = day.toLocaleString('en-US', { month: 'long' })
  const name = `(?:${month}|${month.slice(0, 3)})\\.?`, nth = `0?${d}(?:st|nd|rd|th)?`
  return new RegExp([
    `\\b${name}\\s+${nth}\\b`, `\\b${nth}\\s+(?:of\\s+)?${name}(?![a-z])`, `(?<!\\d)0?${m}월\\s*0?${d}일`,
    `(?<!\\d)(?:${y}|${y % 100})\\s?[-./]\\s?0?${m}\\s?[-./]\\s?0?${d}(?!\\d)`, `(?<!\\d)${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}(?!\\d)`,
  ].join('|'), 'i').test(words)
}

/** Turns what an AI wrote down into the files of a mini-app. They are read back with the same checks as any other. */
export function draftFiles(input: unknown, version = '1.0.0'): { id: string; files: { 'SKILL.md': string; 'miniapp.json': string } } {
  const from = onlyKeys(input, ['id', 'title', 'summary', 'description', 'steps', 'sites', 'apps', 'changes', 'signed_in', 'inputs', 'replace'], 'The mini-app')
  const { id, title, summary, description, steps, sites = [], apps = [], changes = false, signed_in = false, inputs = [] } = from
  const line = String(description ?? '').replace(/\s+/g, ' ').trim()
  const body = String(steps ?? '').trim()
  if (!body || body.length > 8000) fail('steps has to be up to 8000 characters.')
  const files = {
    'SKILL.md': `---\nname: ${String(id)}\ndescription: ${line}\n---\n\n${body}\n`,
    'miniapp.json': JSON.stringify({ version, title, summary, runs: 'guide', sites, apps, changes, ...(signed_in ? { signedIn: signed_in } : {}), inputs }, null, 2) + '\n',
  }
  parseSkill(files['SKILL.md'], String(id))
  parseManifest(files['miniapp.json'])
  return { id: String(id), files }
}

/**
 * Whether a schedule may let it buy or send without asking each time. Only for fixed code that comes with Zap or
 * that the user allowed: an AI following a guide could be talked into something by a page.
 */
export const canTrust = ({ code, manifest }: MiniApp) => code !== undefined && !!manifest.changes && !!manifest.repeatable && !!manifest.limit
/** What to start with when nobody chose anything: the first option, and practice where there is one. */
export const firstInputs = ({ inputs = [], practice }: Manifest): Record<string, string> =>
  ({ ...Object.fromEntries(inputs.filter(input => input.required && input.options).map(input => [input.name, input.options![0]!])), ...practice })
/** Whether this run is only for practice. */
export const isPractice = ({ practice }: Manifest, inputs: Record<string, string | number>) =>
  !!practice && Object.keys(practice).length > 0 && Object.entries(practice).every(([name, value]) => inputs[name] === value)
/** Whether trying again is harmless. */
export const canRepeat = ({ manifest }: MiniApp) => !manifest.changes || !!manifest.repeatable
/** Whether it may start over when nobody knows how far it got. A message could arrive twice. */
export const canStartOver = (app: MiniApp) => canRepeat(app) && app.manifest.runs !== 'send'

export const withinSites = (address: string, sites: string[]) => {
  try {
    const { hostname, protocol } = new URL(address)
    return protocol === 'https:' && sites.some(site => hostname === site || hostname.endsWith(`.${site}`))
  } catch { return false }
}

/** Keeps only the inputs the mini-app asked for, in the form it asked for. */
export function checkInputs(given: unknown, wanted: MiniInput[] = []): Record<string, string | number> {
  const values: Record<string, string | number> = {}
  const from = isObject(given) ? given : {}
  for (const { name, type, options, required, label } of wanted) {
    const value = from[name]
    if (value === undefined || value === null || value === '') {
      if (required) fail(`Missing: ${label.en} (${name})`)
      continue
    }
    if (type === 'number') {
      const number = Number(value)
      values[name] = Number.isFinite(number) ? number : fail(`${name} has to be a number.`)
    } else {
      const words = String(value).slice(0, 2000)
      values[name] = type !== 'choice' || options!.includes(words) ? words : fail(`${name} has to be one of: ${options!.join(', ')}`)
    }
  }
  return values
}
