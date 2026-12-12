import {
  redactRuntimeEnvironment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'

import type { NephdevdManagedRollbackResult } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { probeActiveNephdevdReadiness } from '../activation/nephdevd-active-readiness'
import { CURRENT_NEPHDEVD_DAEMON_PROTOCOL } from '../activation/nephdevd-daemon-protocol-crossing'
import {
  managedNephdevdInstallDir,
  managedNephdevdSlot,
  resolveLinkedNephdevdContext
} from './nephdevd-managed-runtime-context'

import { readRemoteNephdevdBuildHash } from '../install/nephdevd-remote-build-hash'
import { rollbackNephdevd } from '../install/nephdevd-remote-rollback'
import { collectManagedTerminalCensus } from './nephdevd-terminal-census-client'
import { updateTerminalCounts } from '../activation/nephdevd-fenced-stop'
import { rollbackLiveChatRefusal } from './nephdevd-rollback-admission'
import { findIncompleteManagedNephdevdMigration } from './nephdevd-managed-migration-status'
import { latestNephdevdMigrationInto } from '../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-rollback-mark'
import { refreshMaintainedNephdevdPairing } from './nephdevd-maintenance-pairing-refresh'

import {
  type LifecycleArgs,
  withManagedNephdevdLifecycle,
  followLaunchedServerPort
} from './nephdevd-managed-lifecycle'

export async function rollbackManagedNephdevdEnvironment(
  userDataPath: string,
  args: LifecycleArgs
): Promise<NephdevdManagedRollbackResult> {
  return await withManagedNephdevdLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedNephdevdContext(environment, deployment, args.signal)
      const record = context.activationRecord
      const target = record.previous
      if (!target) {
        return {
          outcome: 'refused',
          code: 'nephdevd_rollback_no_target',
          reason: 'This server has no previous version to roll back to.'
        }
      }
      const crossing = migrationRollbackRefusal(userDataPath, environment, record.activatedAt)
      if (crossing) {
        return crossing
      }
      const slot = managedNephdevdSlot(context, deployment.remotePort, args.signal)
      const targetDir = managedNephdevdInstallDir(context, target)
      const { countFirst, ...recount } = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(userDataPath, environment, record, undefined, options)
      )
      // Recount under lock before rollback stop; this initial census closes no admission.
      const census = await countFirst()
      const chats = rollbackLiveChatRefusal(census)
      if (chats) {
        return chats
      }
      // Require idle because this client cannot prove the older build's daemon protocol attaches to live terminals.
      if (census.liveSessions !== 0) {
        return {
          outcome: 'refused',
          code:
            census.liveSessions === null
              ? 'nephdevd_rollback_census_unavailable'
              : 'nephdevd_rollback_terminals_running',
          reason:
            census.liveSessions === null
              ? 'The server could not count its terminals and kept chats. Retry when it answers.'
              : 'Close any terminals or kept chats on this server before rolling it back.'
        }
      }
      const targetBuildHash = await readRemoteNephdevdBuildHash(slot, targetDir)
      const result = await rollbackNephdevd({
        ...slot,
        record,
        census,
        ...recount,
        targetBuildHash,
        targetDaemonProtocol: CURRENT_NEPHDEVD_DAEMON_PROTOCOL
      })
      if (result.outcome !== 'rolled-back') {
        return result
      }
      const readiness = await probeActiveNephdevdReadiness(
        { ...slot, remoteInstallDir: targetDir },
        { buildHash: targetBuildHash, fullVersion: result.target }
      )
      const updated = await refreshMaintainedNephdevdPairing(userDataPath, environment.id, readiness)
      await followLaunchedServerPort(userDataPath, environment.id)
      return {
        outcome: 'rolled-back',
        environment: redactRuntimeEnvironment(updated),
        activeVersion: result.target,
        discarded: result.discarded
      }
    }
  )
}

/** A post-activation migration is absent from the rollback snapshot; restoring it would discard imported state. */
function migrationRollbackRefusal(
  userDataPath: string,
  environment: KnownRuntimeEnvironment,
  activatedAt: string | null
): NephdevdManagedRollbackResult | null {
  if (findIncompleteManagedNephdevdMigration(userDataPath, environment.id)) {
    return {
      outcome: 'refused',
      code: 'nephdevd_rollback_migration_in_progress',
      reason: 'A migration into this server is still running. Finish it before rolling back.'
    }
  }
  const migratedAt = latestNephdevdMigrationInto(userDataPath, environment)
  if (migratedAt && (activatedAt === null || Date.parse(activatedAt) < Date.parse(migratedAt))) {
    return {
      outcome: 'refused',
      code: 'nephdevd_rollback_crosses_migration',
      reason:
        "The previous version's state predates the projects migrated onto this server; " +
        'rolling back would lose them. Deploy forward instead.'
    }
  }
  return null
}
