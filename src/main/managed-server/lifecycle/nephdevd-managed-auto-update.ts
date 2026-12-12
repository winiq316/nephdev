import {
  planManagedNephdevdAutoUpdate,
  type ManagedNephdevdAutoUpdateSkip
} from './nephdevd-managed-update-decision'
import { NephdevdCrashLoopError } from './nephdevd-managed-crash-loop'
import { materializeNephdevdArtifact } from '../../nephdevd/artifact-slots/nephdevd-artifact-materializer'
import {
  NephdevdArtifactsUnavailableError,
  NephdevdHostUnsupportedError
} from '../../nephdevd/diagnostics/nephdevd-host-unavailable'
import { findIncompleteManagedNephdevdMigration } from './nephdevd-managed-migration-status'
import { NEPHDEVD_ACTIVATION_FENCE_BUSY_CODE } from '../activation/nephdevd-activation-fence-hold'
import { resolveLinkedNephdevdContext } from './nephdevd-managed-runtime-context'
import { runManagedNephdevdUpdate } from './nephdevd-runtime-maintenance'
import { withManagedNephdevdLifecycle } from './nephdevd-managed-lifecycle'
import type { NephdevdUpdateDeferCode } from '../activation/nephdevd-update-plan'
import { readLocalFullVersion } from '../install/remote-versioned-install'

export type ManagedNephdevdAutoUpdateOutcome =
  | { outcome: 'skipped'; reason: ManagedNephdevdAutoUpdateSkip }
  | { outcome: 'updated'; activeVersion: string }
  | { outcome: 'deferred'; code: string; reason: string }
  /** Candidate rejection or update failure; consult host state before assuming the incumbent serves. */
  | { outcome: 'failed'; reason: string }

const WAITING_CODES: ReadonlySet<string> = new Set<
  NephdevdUpdateDeferCode | typeof NEPHDEVD_ACTIVATION_FENCE_BUSY_CODE
>([
  NEPHDEVD_ACTIVATION_FENCE_BUSY_CODE,
  'nephdevd_update_terminals_running',
  'nephdevd_update_terminal_census_unavailable',
  'nephdevd_update_strands_live_terminals',
  'nephdevd_update_daemon_protocol_unverifiable',
  'nephdevd_update_ends_in_process_terminals',
  'nephdevd_update_chats_running',
  'nephdevd_update_chats_uncounted'
])

/** Temporary deferrals retry on later connects; interrupted activations require recovery. */
export function isWaitingNephdevdUpdateDeferral(code: string): boolean {
  return WAITING_CODES.has(code)
}

export async function autoUpdateManagedNephdevdEnvironment(
  userDataPath: string,
  args: {
    environmentId: string
    appVersion: string
    /** Read under the lifecycle lock to observe prior overlapping attempts. */
    failedBefore: () => boolean
    onUpdating: () => void
  }
): Promise<ManagedNephdevdAutoUpdateOutcome> {
  return await withManagedNephdevdLifecycle(userDataPath, args.environmentId, async (managed) => {
    // Restarting during migration would race cutover staging.
    if (findIncompleteManagedNephdevdMigration(userDataPath, managed.environment.id)) {
      return { outcome: 'skipped', reason: 'migrating' }
    }
    const context = await resolveLinkedNephdevdContext(managed.environment, managed.deployment)
    const candidateVersion = await bundledManagedNephdevdVersion(context.serverTarget)
    const plan = planManagedNephdevdAutoUpdate({
      record: context.activationRecord,
      candidateVersion,
      appVersion: args.appVersion,
      failedBefore: args.failedBefore()
    })
    if (plan.action === 'skip') {
      return { outcome: 'skipped', reason: plan.reason }
    }
    args.onUpdating()
    let lockedSkip: ManagedNephdevdAutoUpdateSkip | null = null
    try {
      const result = await runManagedNephdevdUpdate(userDataPath, managed, context, {
        // Another desktop may activate or stop a newer build during upload; recheck under the fence.
        admitRecord: (record) => {
          const locked = planManagedNephdevdAutoUpdate({
            record,
            candidateVersion,
            appVersion: args.appVersion,
            failedBefore: false
          })
          if (locked.action === 'update') {
            return null
          }
          lockedSkip = locked.reason
          return `Auto-update skipped under the host fence: ${locked.reason}.`
        }
      })
      if (lockedSkip) {
        return { outcome: 'skipped', reason: lockedSkip }
      }
      if (result.outcome !== 'deferred') {
        return { outcome: 'updated', activeVersion: result.activeVersion }
      }
      return isWaitingNephdevdUpdateDeferral(result.code)
        ? { outcome: 'deferred', code: result.code, reason: result.reason }
        : { outcome: 'failed', reason: result.reason }
    } catch (error) {
      // The host already runs this build; the brake's reason shows on its server status instead.
      if (error instanceof NephdevdCrashLoopError) {
        return { outcome: 'skipped', reason: 'current' }
      }
      return { outcome: 'failed', reason: error instanceof Error ? error.message : String(error) }
    }
  })
}

type NephdevdTarget = Parameters<typeof materializeNephdevdArtifact>[0]

// Packaged templates cannot change during this session; avoid repeated hashing.
const bundledVersions = new Map<NephdevdTarget, Promise<string | null>>()

/** This build's nephdevd version for `target`; null when the build bundles none for it. */
export function bundledManagedNephdevdVersion(target: NephdevdTarget): Promise<string | null> {
  let version = bundledVersions.get(target)
  if (!version) {
    version = materializeNephdevdArtifact(target).then(readLocalFullVersion, (error: unknown) => {
      if (
        error instanceof NephdevdHostUnsupportedError ||
        error instanceof NephdevdArtifactsUnavailableError
      ) {
        return null
      }
      throw error
    })
    // A transient local failure must not stick for the session.
    version.catch(() => bundledVersions.delete(target))
    bundledVersions.set(target, version)
  }
  return version
}
