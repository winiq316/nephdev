import { vi, type Mock } from 'vitest'
import type {
  NephdevdMigrationCatalogState,
  NephdevdMigrationManifest
} from '../../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import { parseNephdevdMigrationManifest } from '../../../../../shared/nephdevd-migration/nephdevd-migration-manifest-validation'
import { advertisedNephdevdMigrationDestinationCapabilities } from '../../../../nephdevd/migration/nephdevd-migration-destination-capabilities'
import { assertNephdevdMigrationManifestDigest } from '../../../../nephdevd/migration/nephdevd-migration-manifest-digest'
import type { Store } from '../../../../persistence/loading-store/store'
import type { NephdevdMigrationDestinationCatalog } from '../nephdevd-migration-cutover-coordinator'

type Catalog = NephdevdMigrationDestinationCatalog

export type FakeNephdevdMigrationDestination = { commits: number } & {
  [Method in keyof Catalog]: Mock<Catalog[Method]>
}

/** Model idempotent stage and receipt-keyed commit with separate catalog state for each migration, including later deltas. */
export function fakeNephdevdMigrationDestination(): FakeNephdevdMigrationDestination {
  const states = new Map<string, 'absent' | 'staged' | 'committed'>()
  const stateOf = (manifest: Pick<NephdevdMigrationManifest, 'migrationId'>) =>
    states.get(manifest.migrationId) ?? 'absent'
  const view = (manifest: NephdevdMigrationManifest): NephdevdMigrationCatalogState => {
    const state = stateOf(manifest)
    const base = { migrationId: manifest.migrationId, manifestSha256: manifest.manifestSha256 }
    if (state === 'committed') {
      return {
        ...base,
        state,
        receipt: {
          version: 1,
          migrationId: manifest.migrationId,
          manifestSha256: manifest.manifestSha256,
          source: manifest.source,
          importedAt: '2026-10-01T00:00:00.000Z',
          repositoryIds: [],
          projectGroupIds: [],
          folderWorkspaceIds: []
        }
      }
    }
    return state === 'staged'
      ? { ...base, state, stagedAt: '2026-10-01T00:00:00.000Z', snapshotUploads: [] }
      : { ...base, state }
  }
  const destination: FakeNephdevdMigrationDestination = {
    commits: 0,
    readState: vi.fn<Catalog['readState']>(async (manifest: NephdevdMigrationManifest) =>
      view(manifest)
    ),
    stage: vi.fn<Catalog['stage']>(async (manifest: NephdevdMigrationManifest) => {
      if (stateOf(manifest) === 'absent') {
        states.set(manifest.migrationId, 'staged')
      }
      return view(manifest)
    }),
    commit: vi.fn<Catalog['commit']>(async (manifest: NephdevdMigrationManifest) => {
      if (stateOf(manifest) === 'staged') {
        states.set(manifest.migrationId, 'committed')
        destination.commits += 1
      }
      return view(manifest)
    }),
    abort: vi.fn<Catalog['abort']>(async (manifest: NephdevdMigrationManifest) => {
      const aborted = stateOf(manifest) === 'staged'
      if (aborted) {
        states.set(manifest.migrationId, 'absent')
      }
      return { ...view(manifest), aborted, ...(aborted ? {} : { durableAbsent: true as const }) }
    }),
    abortByReference: vi.fn<Catalog['abortByReference']>(async (manifest) => {
      const identity = {
        migrationId: manifest.migrationId,
        manifestSha256: manifest.manifestSha256
      }
      if (stateOf(manifest) === 'committed') {
        return { ...identity, state: 'committed', aborted: false }
      }
      const aborted = stateOf(manifest) === 'staged'
      states.delete(manifest.migrationId)
      return { ...identity, state: 'absent', aborted, durableAbsent: true }
    }),
    stageChunk: vi.fn<Catalog['stageChunk']>(),
    readCapabilities: vi.fn<Catalog['readCapabilities']>(async () => []),
    stageBlobChunk: vi.fn<Catalog['stageBlobChunk']>()
  }
  return destination
}

/** A host server's real import, behind manifests sent as the RPC handler receives them. */
export function storeBackedNephdevdMigrationDestination(server: Store): Catalog {
  const sent = (manifest: NephdevdMigrationManifest): NephdevdMigrationManifest => {
    const raw = JSON.parse(JSON.stringify(manifest))
    assertNephdevdMigrationManifestDigest(raw)
    return parseNephdevdMigrationManifest(raw)
  }
  return {
    readState: async (manifest) => server.getNephdevdMigrationCatalogState(sent(manifest)),
    stage: async (manifest) => server.stageNephdevdMigrationCatalog(sent(manifest)),
    commit: async (manifest) => server.commitStagedNephdevdMigrationCatalog(sent(manifest)),
    abort: async (manifest) => {
      const result = server.abortStagedNephdevdMigrationCatalog(sent(manifest))
      return result.aborted ? result : { ...result, durableAbsent: true as const }
    },
    abortByReference: async (reference) =>
      server.abortStagedNephdevdMigrationCatalogByReference(reference),
    stageChunk: async (request) => server.stageNephdevdMigrationSnapshotChunk(request),
    readCapabilities: async () => advertisedNephdevdMigrationDestinationCapabilities(),
    stageBlobChunk: async (request) => server.stageNephdevdMigrationBlobChunk(request)
  }
}
