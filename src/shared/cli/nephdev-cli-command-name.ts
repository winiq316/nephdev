import { getAppEnvironment, hasAppEnvironment } from '../app-lifecycle/app-environment'

export function getNephdevCliCommandNameForPlatform(platform: NodeJS.Platform): string {
  if (platform === 'linux') {
    return 'nephdev-ide'
  }
  if (platform === 'win32') {
    return 'nephdev.cmd'
  }
  return 'nephdev'
}

/** The GNOME-conflict `nephdev-ide` rename is desktop-only: SSH relays and headless NephDev servers put plain `nephdev` on PATH. */
export function skipsLinuxNephdevCliRename(isRemote: boolean | undefined): boolean {
  if (isRemote) {
    return true
  }
  // Only a headless server publishes its own launcher; Windows ones (WSL launches) keep the rename.
  const launcher = hasAppEnvironment() ? getAppEnvironment().getCliLauncherPath?.() : null
  return launcher?.endsWith('/nephdev') ?? false
}
