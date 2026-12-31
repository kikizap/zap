/** Auto: use apps without asking first. Ask: ask once per app and task. */
export const computerModes = ['auto', 'ask', 'off'] as const
export type ComputerMode = (typeof computerModes)[number]

export interface AppRequest {
  /** A bundle id, path or name, as Codex gives it. */
  app: string
  name: string
  /** How risky Codex considers the action. */
  risk?: string
}

/**
 * Apps Zap never controls: anything that could run commands, change security, reveal passwords or
 * approve Zap's own requests. Browsers are left to Zap's own browser, which has its own rules.
 */
const offLimits = new RegExp([
  'terminal|iterm|warp|ghostty|kitty|alacritty|wezterm|hyper\\b|powershell|cmd\\.exe|windowsterminal|script ?editor|automator|shortcuts|단축어|터미널|스크립트 편집기',
  'system ?(settings|preferences)|시스템 (설정|환경설정)|control ?panel|securityagent|installer|activity ?monitor|disk ?utility|registry',
  'keychain|키체인|passwords|암호|1password|bitwarden|lastpass|dashlane|keeper|authenticator',
  'chatgpt|codex|claude|cursor|visual ?studio ?code|vscode|com\\.kikizap\\.zap|\\bzap\\b|\\bxcode\\b|jetbrains',
  'safari|chrome|chromium|firefox|\\bedge\\b|edgemac|\\bbrave\\b|\\barc\\b|thebrowser|opera|vivaldi|whale',
].join('|'), 'i')

export function judgeApp({ app, name, risk }: AppRequest, mode: ComputerMode): 'allow' | 'ask' | 'refuse' {
  if (mode === 'off' || !app.trim() || offLimits.test(app) || offLimits.test(name)) return 'refuse'
  // Being automatic covers ordinary use of an app, not something Codex itself calls risky.
  if (risk && risk !== 'low') return 'ask'
  return mode === 'auto' ? 'allow' : 'ask'
}
