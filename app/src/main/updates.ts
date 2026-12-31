import { autoUpdater } from 'electron'
import type { AppUpdater } from 'electron-updater'

/** Keeps the public copy up to date. It downloads a newer version by itself, and starts it when the user says so or quits Zap. */
export class Updates {
  /** The newer version, once it is here and only needs a restart. */
  ready?: string
  private updater?: AppUpdater
  private waiting?: ReturnType<typeof setInterval>

  constructor(private host: { /** Zap is in the middle of something. */ busy(): boolean; changed(): void }) {}

  async start() {
    const { autoUpdater: updater } = (await import('electron-updater')).default
    this.updater = updater
    updater.autoDownload = updater.autoInstallOnAppQuit = true
    updater.logger = null
    updater.on('update-downloaded', ({ version }) => {
      this.ready = version
      this.host.changed()
    })
    // Offline, most likely. There is always a next time.
    updater.on('error', error => console.error('Could not update:', error.message))
    const look = () => void updater.checkForUpdates().catch(() => { /* The event above says why. */ })
    setTimeout(look, 10_000)
    setInterval(look, 6 * 3_600_000)
  }

  /** Starts the new version, as soon as nothing would be cut off. */
  restart() {
    if (!this.ready || this.waiting) return
    const go = () => {
      if (this.host.busy()) return
      clearInterval(this.waiting)
      this.updater?.quitAndInstall()
    }
    this.waiting = setInterval(go, 2000)
    go()
  }
}

/** The windows are closed before the app quits, and Zap's own would only hide. */
export const beforeUpdate = (listener: () => void) => { autoUpdater.on('before-quit-for-update', listener) }
