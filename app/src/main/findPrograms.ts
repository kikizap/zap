import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { BrainName } from '../core/bridge'

function runnable(file: string) {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}

const inChatGPT = 'ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'

/** Finds a program the user already installed. Zap does not install, change or bundle it. */
export function findProgram(name: BrainName, platform = process.platform, env = process.env): string | undefined {
  const chosen = env[`ZAP_${name.toUpperCase()}_PATH`]
  if (chosen) return runnable(chosen) ? chosen : undefined
  // On Windows npm also creates .cmd files, but only a real executable can be started without a shell.
  const file = platform === 'win32' ? `${name}.exe` : name
  const folders = [...(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean), join(homedir(), '.local/bin')]
  // Apps opened from the Finder do not get the PATH set up in a terminal.
  if (platform !== 'win32') folders.push('/opt/homebrew/bin', '/usr/local/bin')
  const files = folders.map(folder => join(folder, file))
  // The ChatGPT app's copy comes first because it is updated along with the available models.
  if (name === 'codex' && platform === 'darwin') {
    files.unshift(join('/Applications', inChatGPT), join(homedir(), 'Applications', inChatGPT))
  }
  return files.find(runnable)
}
