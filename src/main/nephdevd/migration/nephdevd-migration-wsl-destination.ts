// In-place WSL moves require the desktop-launched nephdevd in the source distro to own the unchanged paths.
import type { NephdevdMigrationManifestSource } from '../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import { isNephdevdMigrationLocalWslSource } from '../../../shared/nephdevd-migration/nephdevd-migration-source-kind'
import { isWslHostNephdevdProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { NEPHDEVD_WSL_DISTRO_GUID_ENV } from '../../../shared/remote-runtime/serve-supervisor/nephdevd-server-launch-env'

export const NEPHDEVD_MIGRATION_SOURCE_NOT_THIS_HOST = 'nephdevd_migration_source_not_this_host'

export function servesLocalWslMigrationSource(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  return isWslHostNephdevdProcess(env, platform)
}

// E2E hosts stand in for a WSL host's nephdevd; a real one is identified by isWslHostNephdevdProcess.
export const NEPHDEV_E2E_WSL_MOVE_DESTINATION_ENV = 'NEPHDEV_E2E_WSL_MOVE_DESTINATION'

/**
 * Whether this host is a WSL move's destination: it installs moved panes' terminal history and
 * serves their stored scrollback. Every other host keeps that wire surface off.
 */
export function servesWslMovedPaneHistory(env: NodeJS.ProcessEnv = process.env): boolean {
  return isWslHostNephdevdProcess(env) || env[NEPHDEV_E2E_WSL_MOVE_DESTINATION_ENV] === '1'
}

export function assertNephdevdMigrationSourceServedHere(
  source: NephdevdMigrationManifestSource,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): void {
  if (!isNephdevdMigrationLocalWslSource(source)) {
    return
  }
  // WSL distro names and their UNC forms are case-insensitive.
  const distro = env.WSL_DISTRO_NAME?.trim().toLowerCase()
  if (!servesLocalWslMigrationSource(env, platform) || distro !== source.distro.toLowerCase()) {
    throw new Error(NEPHDEVD_MIGRATION_SOURCE_NOT_THIS_HOST)
  }
  // Re-registering a distro reuses its name, not its files; require its registry ID when supplied.
  const guid = env[NEPHDEVD_WSL_DISTRO_GUID_ENV]?.trim().toLowerCase()
  if (source.distroGuid !== undefined && guid !== source.distroGuid.toLowerCase()) {
    throw new Error(NEPHDEVD_MIGRATION_SOURCE_NOT_THIS_HOST)
  }
}
