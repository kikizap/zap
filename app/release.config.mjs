// The build that anyone can download. `scripts/release.sh` makes and checks it, and docs/release.md says how to publish it.
import { readFileSync } from 'node:fs'

const { build } = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8'))
const entitlements = 'build/entitlements.mac.plist'

/** Mini-apps that stay out of it for now. */
export const held = ['lotto-buy', 'kakao-send']

export default {
  ...build,
  files: ['out/**', '!**/*.map', '!node_modules/**/*.{md,ts,mts,cts}', '!node_modules/**/{test,tests,docs}/**'],
  directories: { output: 'release' },
  // Every file is signed by itself, so the languages Zap does not speak would take minutes.
  electronLanguages: ['en', 'ko'],
  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    loadBrowserProcessSpecificV8Snapshot: false,
    // Zap's own pages are files.
    grantFileProtocolExtraPrivileges: true,
  },
  extraResources: [
    { from: 'miniapps', to: 'miniapps', filter: ['**/*', ...held.map(name => `!${name}{,/**}`)] },
    { from: 'build/native', to: '.', filter: ['zap-reminders'] },
    { from: 'node_modules/electron/dist', to: 'licenses', filter: ['LICENSE', 'LICENSES.chromium.html'] },
  ],
  mac: {
    ...build.mac, hardenedRuntime: true, gatekeeperAssess: false, entitlements, entitlementsInherit: entitlements, minimumSystemVersion: '13.0',
    artifactName: 'Zap-${version}-${arch}-mac.${ext}',
    target: [{ target: 'dmg', arch: ['arm64'] }, { target: 'zip', arch: ['arm64'] }],
    // Without Apple's check, macOS refuses to open the app on other computers.
    notarize: !!(process.env.APPLE_KEYCHAIN_PROFILE || process.env.APPLE_API_KEY),
  },
  dmg: { artifactName: 'Zap-${version}-${arch}.${ext}', title: 'Zap', window: { width: 540, height: 360 }, contents: [{ x: 150, y: 170 }, { x: 390, y: 170, type: 'link', path: '/Applications' }] },
  // Installed copies look here for a newer one. A test can point them somewhere else.
  publish: process.env.ZAP_FEED ? { provider: 'generic', url: process.env.ZAP_FEED } : { provider: 'github', owner: 'kikizap', repo: 'zap' },
}
