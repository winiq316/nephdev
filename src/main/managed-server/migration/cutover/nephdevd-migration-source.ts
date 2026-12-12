/** Expose fenced-source checks/release through the cutover port; conversion owns terminal assessment, export and fence acquisition. */
import type { NephdevdMigrationSourceKind } from '../../../../shared/nephdevd-migration/nephdevd-migration-source-kind'
import type {
  NephdevdMigrationCatalogPayload,
  NephdevdMigrationManifest
} from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import type { NephdevdMigrationSourceCutover } from '../../../../shared/nephdevd-migration/nephdevd-migration-source-cutover'
import type {
  NephdevdMigrationExportedBlob,
  NephdevdMigrationManifestExportOptions
} from '../../../persistence/migrating-nephdevd-catalog/source/catalog/nephdevd-migration-manifest-export'
import type {
  NephdevdMigrationFenceResult,
  NephdevdMigrationFenceState
} from '../../../ssh/migration-source/nephdevd-migration-source-fence'
import type { NephdevdMigrationTerminalVerdict } from '../../../ssh/migration-source/nephdevd-migration-terminal-gate'

export type NephdevdMigrationSourceCutoverPort = {
  /** Before every stage and commit; throws unless the fenced source still matches the journal.
   * Returns the bytes of the blobs its manifest names, which that match proves are the journaled ones. */
  verifyFence: (cutover: NephdevdMigrationSourceCutover) => NephdevdMigrationExportedBlob[]
  /** Drops the fence, then the journal; only on proof the destination holds nothing. */
  releaseFence: (cutover: NephdevdMigrationSourceCutover) => Promise<void>
}

type NephdevdMigrationFenceAcquireArgs = {
  destinationEnvironmentId: string
  destinationName: string
  terminalProof: NephdevdMigrationTerminalVerdict
  now?: () => Date
  signal?: AbortSignal
}

export type NephdevdMigrationSource = NephdevdMigrationSourceCutoverPort & {
  readonly kind: NephdevdMigrationSourceKind
  readonly journalKey: string
  collectCatalog: () => NephdevdMigrationCatalogPayload
  /** Rewrite paths before signing; export must not mutate source. */
  exportManifest: (options?: NephdevdMigrationManifestExportOptions) => NephdevdMigrationManifest
  /** Before the fence. Loss of contact is `unverifiable`, never `exited`. */
  assessTerminals: () => Promise<NephdevdMigrationTerminalVerdict>
  retireProvenExitedTerminals: (proof: NephdevdMigrationTerminalVerdict) => void
  /** Throws when the journal cannot be read: an unreadable record keeps the source fenced. */
  resolveFence: () => NephdevdMigrationFenceState
  /** Journal, then fence, then flush, then the terminal re-check under the fence. */
  acquireFence: (args: NephdevdMigrationFenceAcquireArgs) => Promise<NephdevdMigrationFenceResult>
}
