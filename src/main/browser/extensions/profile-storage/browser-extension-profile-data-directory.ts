import { app } from 'electron'
import { join } from 'node:path'

let nephdevProfileDirectory: string | null = null

/** Browser profile ids repeat across NephDev profiles ("default"), so their extension data lives per NephDev profile. */
export function configureBrowserExtensionProfileDataDirectory(profileDirectory: string): void {
  nephdevProfileDirectory = profileDirectory
}

/** Root of the per-browser-profile extension stores (sync storage, grants and state, DNR). */
export function getBrowserExtensionProfileDataDirectory(): string {
  return join(nephdevProfileDirectory ?? app.getPath('userData'), 'browser-extensions')
}
