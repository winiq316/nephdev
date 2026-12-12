import { join } from 'node:path'

// Why `nephdev-ide` on Linux: GNOME NephDev ships /usr/bin/nephdev, so the CLI never claims that name.
export const LINUX_CLI_COMMAND_NAME = 'nephdev-ide'

// Keep path-only callers independent of cli-installer's Electron dependency.
export function getBundledLauncherPath(
  platform: NodeJS.Platform,
  resourcesPath: string
): string | null {
  if (platform === 'darwin') {
    return join(resourcesPath, 'bin', 'nephdev')
  }
  if (platform === 'linux') {
    return join(resourcesPath, 'bin', LINUX_CLI_COMMAND_NAME)
  }
  if (platform === 'win32') {
    return join(resourcesPath, 'bin', 'nephdev.exe')
  }
  return null
}
