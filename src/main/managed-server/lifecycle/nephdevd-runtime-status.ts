import type { NephdevdManagedRuntimeStatus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import type { NephdevdActivationTransaction } from '../activation/nephdevd-activation-transaction'
import { readNephdevdActivationTransaction } from '../activation/nephdevd-activation-transaction-store'
import {
  requireManagedNephdevdEnvironment,
  resolveLinkedNephdevdContext
} from './nephdevd-managed-runtime-context'
import { currentManagedNephdevdUpdateDeferral } from './nephdevd-managed-update-deferrals'
import { findIncompleteManagedNephdevdMigration } from './nephdevd-managed-migration-status'
import { collectManagedTerminalCensus } from './nephdevd-terminal-census-client'
import { UNVERIFIABLE_NEPHDEVD_TERMINAL_CENSUS } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { bundledManagedNephdevdVersion } from './nephdevd-managed-auto-update'
import { availableManagedNephdevdUpdate } from './nephdevd-managed-update-decision'

/** Read host records without repairing them. */
export async function getManagedNephdevdRuntimeStatus(
  userDataPath: string,
  selector: string,
  signal?: AbortSignal,
  options: { terminalCensus?: boolean } = {}
): Promise<NephdevdManagedRuntimeStatus> {
  const { environment, deployment } = await requireManagedNephdevdEnvironment(userDataPath, selector)
  const { status, record, serverTarget } = await runTargetLifecycle(
    deployment.sshTargetId,
    async () => {
      const context = await resolveLinkedNephdevdContext(environment, deployment, signal)
      const record = context.activationRecord
      const transaction = await readNephdevdActivationTransaction({
        conn: context.connection,
        host: context.host,
        remoteHome: context.remoteHome,
        signal
      })
      const status: NephdevdManagedRuntimeStatus = {
        environmentId: environment.id,
        sshTargetId: context.target.id,
        activeVersion: record.active,
        activeAppVersion: record.active ? (record.activeAppVersion ?? null) : null,
        previousVersion: record.previous,
        activatedAt: record.activatedAt,
        rollbackAvailable: Boolean(record.previous && record.snapshot),
        recovery: transaction ? managedRecoveryStatus(transaction) : null,
        terminals:
          options.terminalCensus === false
            ? UNVERIFIABLE_NEPHDEVD_TERMINAL_CENSUS
            : await collectManagedTerminalCensus(userDataPath, environment, record),
        migration: migrationStatus(userDataPath, environment.id),
        deferredUpdate: currentManagedNephdevdUpdateDeferral(environment.id, record)
      }
      return { status, record, serverTarget: context.serverTarget }
    }
  )
  // Outside the host queue: hashing the local template must not hold up host actions.
  // A local template fault hides only the offer, never the host's status.
  const candidateVersion = await bundledManagedNephdevdVersion(serverTarget).catch(() => null)
  return {
    ...status,
    availableUpdate: availableManagedNephdevdUpdate({
      record,
      candidateVersion,
      appVersion: getAppEnvironment().getVersion(),
      deferredCandidateVersion: status.deferredUpdate?.candidateVersion ?? null
    })
  }
}

function managedRecoveryStatus(
  transaction: NephdevdActivationTransaction
): NonNullable<NephdevdManagedRuntimeStatus['recovery']> {
  switch (transaction.operation) {
    case 'activate':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.candidateVersion,
        startedAt: transaction.startedAt
      }
    case 'rollback':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.targetVersion,
        startedAt: transaction.startedAt
      }
    case 'decommission':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.activeVersion,
        startedAt: transaction.startedAt
      }
  }
}

function migrationStatus(
  userDataPath: string,
  environmentId: string
): NephdevdManagedRuntimeStatus['migration'] {
  const migration = findIncompleteManagedNephdevdMigration(userDataPath, environmentId)
  return migration
    ? { migrationId: migration.migrationId, phase: migration.phase, startedAt: migration.startedAt }
    : null
}
