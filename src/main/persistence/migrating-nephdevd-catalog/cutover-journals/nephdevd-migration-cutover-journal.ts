/** Persist journals in owner-only profile sidecars: older profile schemas drop unknown fields but retain fences, so an in-profile journal could vanish on downgrade. Unreadable journals fail closed. */
import {
  MAX_NEPHDEVD_MIGRATION_SOURCE_CUTOVERS,
  isRetainedNephdevdMigrationSourceCutover,
  parseNephdevdMigrationSourceCutover,
  type NephdevdMigrationSourceCutover
} from '../../../../shared/nephdevd-migration/nephdevd-migration-source-cutover'
import {
  createMigrationJournalDirectory,
  orderMigrationJournalChain
} from './migration-journal-directory'

class NephdevdMigrationCutoverJournalUnreadableError extends Error {
  constructor(detail: string) {
    super(`The migration journal cannot be read, so the SSH host stays fenced: ${detail}`)
    this.name = 'NephdevdMigrationCutoverJournalUnreadableError'
  }
}

type JournalChangeListener = (userDataPath: string) => void
let journalChangeListener: JournalChangeListener | null = null

export function setNephdevdMigrationJournalChangeListener(
  listener: JournalChangeListener | null
): void {
  journalChangeListener = listener
}

const journals = createMigrationJournalDirectory({
  directoryName: 'nephdevd-migration-cutovers',
  // A manifest carries catalog rows and dormant session state, never scrollback bytes.
  maxFileBytes: 16 * 1024 * 1024,
  parse: parseNephdevdMigrationSourceCutover,
  unreadable: (detail) => new NephdevdMigrationCutoverJournalUnreadableError(detail),
  onChange: (userDataPath) => journalChangeListener?.(userDataPath)
})

export function nephdevdMigrationCutoverJournalDirectory(userDataPath: string): string {
  return journals.directory(userDataPath)
}

/** Never skip an unreadable or untrusted journal. */
export function listNephdevdMigrationSourceCutovers(
  userDataPath: string
): NephdevdMigrationSourceCutover[] {
  return journals.list(userDataPath)
}

export function findNephdevdMigrationSourceCutoverForTarget(
  userDataPath: string,
  sshTargetId: string
): NephdevdMigrationSourceCutover | null {
  const chain = listNephdevdMigrationCutoverChainForTarget(userDataPath, sshTargetId)
  return chain.at(-1) ?? null
}

/** Oldest first; throws unless the target's journals form one chain of delta moves. */
export function listNephdevdMigrationCutoverChainForTarget(
  userDataPath: string,
  sshTargetId: string
): NephdevdMigrationSourceCutover[] {
  const matches = listNephdevdMigrationSourceCutovers(userDataPath).filter(
    (cutover) => cutover.sshTargetId === sshTargetId
  )
  return orderMigrationJournalChain(
    matches,
    (detail) => new NephdevdMigrationCutoverJournalUnreadableError(detail),
    `SSH target ${sshTargetId}`
  )
}

/** Flush before returning so later fence writes always have a durable journal. */
export function writeNephdevdMigrationSourceCutover(
  userDataPath: string,
  cutover: NephdevdMigrationSourceCutover
): void {
  const parsed = parseNephdevdMigrationSourceCutover(cutover)
  const existing = listNephdevdMigrationSourceCutovers(userDataPath)
  // Finished retained cutovers can wait two releases; only in-flight journals count toward the bound.
  const inFlight = existing.filter(
    (entry) => entry.phase !== 'source-retired' && !isRetainedNephdevdMigrationSourceCutover(entry)
  )
  if (
    !existing.some((entry) => entry.migrationId === parsed.migrationId) &&
    inFlight.length >= MAX_NEPHDEVD_MIGRATION_SOURCE_CUTOVERS
  ) {
    throw new Error('nephdevd_migration_cutover_capacity_exceeded')
  }
  journals.write(userDataPath, parsed)
}

export function removeNephdevdMigrationSourceCutover(userDataPath: string, migrationId: string): void {
  journals.remove(userDataPath, migrationId)
}

export function removeNephdevdMigrationJournalsForDestination(
  userDataPath: string,
  sshTargetId: string,
  environmentId: string
): void {
  for (const cutover of listNephdevdMigrationSourceCutovers(userDataPath)) {
    if (cutover.sshTargetId === sshTargetId && cutover.destinationEnvironmentId === environmentId) {
      removeNephdevdMigrationSourceCutover(userDataPath, cutover.migrationId)
    }
  }
}
