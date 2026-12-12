import {
  isRetainedNephdevdMigrationSourceCutover,
  type NephdevdMigrationSourceCutover
} from '../../../shared/nephdevd-migration/nephdevd-migration-source-cutover'
import {
  getNephdevdSshDeployment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { listNephdevdMigrationSourceCutovers } from '../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-cutover-journal'

type NephdevdManagedPendingMigration = {
  migrationId: string
  environmentId: string
  name: string
  sshTargetId: string
  phase: NephdevdMigrationSourceCutover['phase']
  startedAt: string
}

/** Unreadable journals must not look like absent migrations. */
export function listPendingManagedNephdevdMigrations(
  userDataPath: string
): NephdevdManagedPendingMigration[] {
  return (
    listNephdevdMigrationSourceCutovers(userDataPath)
      // Committed/retained journals preserve downgrade recovery, not pending migration work.
      .filter(
        (cutover) =>
          cutover.phase !== 'source-retired' && !isRetainedNephdevdMigrationSourceCutover(cutover)
      )
      .map((cutover) => ({
        migrationId: cutover.migrationId,
        environmentId: cutover.destinationEnvironmentId,
        name: cutover.destinationName,
        sshTargetId: cutover.sshTargetId,
        phase: cutover.phase,
        startedAt: cutover.startedAt
      }))
  )
}

export function findIncompleteManagedNephdevdMigration(
  userDataPath: string,
  environmentId: string
): NephdevdManagedPendingMigration | null {
  return (
    listPendingManagedNephdevdMigrations(userDataPath).find(
      (migration) => migration.environmentId === environmentId
    ) ?? null
  )
}

export function environmentMatchesManagedNephdevdCutover(
  environment: KnownRuntimeEnvironment,
  cutover: NephdevdMigrationSourceCutover
): boolean {
  const deployment = getNephdevdSshDeployment(environment)
  return (
    environment.id === cutover.destinationEnvironmentId &&
    environment.name === cutover.destinationName &&
    deployment?.sshTargetId === cutover.sshTargetId &&
    deployment.sshTargetGeneration === cutover.sshTargetGeneration
  )
}
