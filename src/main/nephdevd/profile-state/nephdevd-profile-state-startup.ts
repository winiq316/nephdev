import { createProfileStateStoreForStartup } from '../../persistence/profile-state/startup/profile-state-startup-authority'
import type { ProfileStateStoreFactoryResult } from '../../persistence/profile-state/startup/profile-state-store-factory'
import { ensureActiveNephdevProfile } from '../../nephdev-profiles/profile-index-store'
import { initializeTeamCapabilities } from '../../nephdev-profiles/cloud-auth/initialize-team-capabilities'
import { initNephdevProfilePaths } from '../../nephdev-profiles/profile-storage-paths'
import { initSshHostKeyStoreFile } from '../../ssh/host-keys/ssh-host-key-store'
import { initNephdevdHeldFenceTokenFile } from '../../managed-server/activation/nephdevd-held-fence-tokens'
import { emitNephdevdProfileStateAuthoritySelected } from './nephdevd-profile-state-telemetry'
import { isWslHostNephdevdProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { recordNephdevdServedProfile } from '../nephdevd-served-profile'

/** WSL hosts are held to a per-distro memory budget; the idle writer thread costs ~13-15 MB. */
export const WSL_HOST_PROFILE_WRITER_IDLE_STOP_MS = 60_000

/** SSH hosts keep their writer thread running; WSL hosts and desktop retire it when idle. */
export function nephdevdProfileWriterIdleStopMs(
  isWslHost: () => boolean = isWslHostNephdevdProcess
): number | undefined {
  return isWslHost() ? WSL_HOST_PROFILE_WRITER_IDLE_STOP_MS : undefined
}

/** Main's WSL startup steps, for a desktop backend core that loads the store in main's place. */
export type ProfileStateWslStartup = {
  /** Before the saved drive answers: a pending UNC conversion rewrites the profile on disk. */
  beforeDriveAnswers(profileId: string): Promise<void>
  /** After them, before the store: the move fence and the moved chats checked against it. */
  beforeStore(): Promise<void>
  /** Once project drives are classified: interrupted moves are reset or finished, bounded. */
  afterDrives(store: ProfileStateStoreFactoryResult['store']): Promise<void>
}

let desktopCoreWslStartup: ProfileStateWslStartup | undefined

/** Only the desktop backend core sets these, before activation; an nephdevd core never does. */
export function setDesktopCoreWslStartup(steps: ProfileStateWslStartup | undefined): void {
  desktopCoreWslStartup = steps
}

type NephdevdProfileStateStartup = {
  store: ProfileStateStoreFactoryResult['store']
  authority: {
    backend: ProfileStateStoreFactoryResult['backend']
    classification: ProfileStateStoreFactoryResult['classification']
    authority_mode: 'sqlite-established'
    runtime: 'nephdevd'
    migrated: boolean
  }
}

export async function createNephdevdProfileStateStartup(
  userDataPath: string
): Promise<NephdevdProfileStateStartup> {
  const wsl = desktopCoreWslStartup
  initNephdevProfilePaths()
  const profile = ensureActiveNephdevProfile(userDataPath)
  await initializeTeamCapabilities(userDataPath, profile.profile)
  await wsl?.beforeDriveAnswers(profile.profile.id)
  // As main does: install the access gate's mapped-drive checks, then seed saved drive answers,
  // before the store loads, so a backend or nephdevd core gates a WSL-mapped project like main.
  const { loadWslMappedDriveStartup } =
    await import('../../wsl/filesystem/wsl-mapped-drive-startup')
  const classifyProjectDrives = await loadWslMappedDriveStartup(userDataPath)
  await wsl?.beforeStore()
  // Real persistence avoids falsely empty RPCs; headless authority keeps automations owned by this host.
  const result = await createProfileStateStoreForStartup({
    userDataPath,
    dataFile: profile.dataFile,
    databaseFile: profile.stateDatabaseFile,
    profileId: profile.profile.id,
    runtime: 'nephdevd',
    storageAuthority: 'runtime',
    writerIdleStopMs: nephdevdProfileWriterIdleStopMs()
  })
  const authority = {
    backend: result.backend,
    classification: result.classification,
    authority_mode: 'sqlite-established' as const,
    runtime: 'nephdevd' as const,
    migrated: result.migrated
  }
  try {
    // Before any scan, sweep or restore reads a project's drive: only a known WSL letter is gated.
    await classifyProjectDrives(result.store)
    await wsl?.afterDrives(result.store)
    initSshHostKeyStoreFile(profile.dataFile)
    initNephdevdHeldFenceTokenFile(profile.dataFile)
    emitNephdevdProfileStateAuthoritySelected(authority)
    recordNephdevdServedProfile(profile.profile.id)
    return { store: result.store, authority }
  } catch (error) {
    try {
      await result.store.freezeWritesAsync()
    } catch (closeError) {
      console.error(
        '[persistence] Failed to close profile persistence after startup failure:',
        closeError
      )
    }
    throw error
  }
}
