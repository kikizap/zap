// check-bundle.mjs <Zap.app>   Looks through a finished app before anyone gets it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import config, { held } from '../release.config.mjs'

const app = process.argv[2], problems = []
const resources = join(app, 'Contents/Resources')

// 1. Every switch in the binary is the way it was meant to be. A new one in a later Electron has to be decided on.
const names = ['runAsNode', 'enableCookieEncryption', 'enableNodeOptionsEnvironmentVariable', 'enableNodeCliInspectArguments', 'enableEmbeddedAsarIntegrityValidation', 'onlyLoadAppFromAsar', 'loadBrowserProcessSpecificV8Snapshot', 'grantFileProtocolExtraPrivileges', 'wasmTrapHandlers']
// The builder cannot set this one, so it stays as Electron has it.
const wanted = { ...config.electronFuses, wasmTrapHandlers: true }
const binary = readFileSync(join(app, 'Contents/Frameworks/Electron Framework.framework/Electron Framework'))
const mark = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'), at = binary.indexOf(mark) + mark.length
if (at < mark.length) problems.push('There are no fuses in the binary.')
else {
  const wire = [...binary.subarray(at + 2, at + 2 + binary[at + 1])].map(byte => ({ 48: false, 49: true })[byte])
  wire.forEach((on, n) => { if (on !== undefined && on !== wanted[names[n]]) problems.push(`Fuse ${names[n] ?? `number ${n}, which is new`} is ${on}.`) })
  if (wire.length < names.length) problems.push(`Only ${wire.length} fuses were found.`)
}

// 2. Nothing in it helps to read secrets, and nothing is one.
const secrets = [/(?<![\w-])sk-[\w-]{20,}/, /(?<![A-Z0-9])AKIA[0-9A-Z]{16}(?![A-Z0-9])/, /(?<!\w)gh[opusr]_[A-Za-z0-9]{36}/, /github_pat_\w{82}/, /xox[bpa]-(?:\d+-)+[A-Za-z0-9]{10,}/, /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/, /(?<![\w-])eyJ[\w-]{15,}\.eyJ[\w-]{15,}\./]
const walk = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? walk(join(folder, entry.name)) : entry.isFile() ? [join(folder, entry.name)] : []))
for (const file of walk(resources)) {
  const name = file.slice(resources.length + 1), text = readFileSync(file, 'latin1')
  if (name.endsWith('.map') || /[#@] sourceMappingURL=data:/.test(text)) problems.push(`There is a source map in ${name}.`)
  if (secrets.some(pattern => pattern.test(text))) problems.push(`Something in ${name} looks like a secret.`)
  if (text.includes('/Users/')) problems.push(`A path of this computer is in ${name}.`)
}

// 3. What is not for everyone yet stays out.
const inside = readdirSync(join(resources, 'miniapps'))
for (const name of held) if (inside.includes(name)) problems.push(`${name} must not be in here.`)
if (readdirSync(resources).includes('zap-kakao')) problems.push('zap-kakao must not be in here.')

if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
const size = folder => readdirSync(folder, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isDirectory() ? size(join(folder, entry.name)) : entry.isFile() ? statSync(join(folder, entry.name)).size : 0), 0)
console.log(`Checked. ${(size(app) / 1e6).toFixed(0)} MB, of which Zap's own code is ${(statSync(join(resources, 'app.asar')).size / 1e6).toFixed(1)} MB.`)
