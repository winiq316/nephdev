import type { z } from 'zod'
import {
  NephdevdMigrationCatalogParams,
  NephdevdMigrationCatalogReferenceParams,
  NephdevdMigrationCommitCatalogParams
} from '../../../../../shared/rpc-contract/host-management/nephdevd-migration-params'
import { parseNephdevdMigrationManifest } from '../../../../../shared/nephdevd-migration/nephdevd-migration-manifest-validation'
import { NephdevdMigrationSnapshotChunkRequestSchema } from '../../../../../shared/nephdevd-migration/nephdevd-migration-scrollback'
import { NephdevdMigrationBlobChunkRequestSchema } from '../../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import { assertNephdevdMigrationManifestDigest } from '../../../../nephdevd/migration/nephdevd-migration-manifest-digest'
import { assertNephdevdMigrationSourceServedHere } from '../../../../nephdevd/migration/nephdevd-migration-wsl-destination'
import { defineMethod, type RpcContext } from '../../core'

export const NEPHDEVD_MIGRATION_METHODS = [
  defineMethod({
    name: 'nephdevd.migration.stageCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: NephdevdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageNephdevdMigrationCatalog(migrationManifest(params), {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'nephdevd.migration.commitCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: NephdevdMigrationCommitCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.commitStagedNephdevdMigrationCatalog(migrationManifest(params), {
        signal: context.signal,
        ...(params.expectedBlobs ? { expectedBlobs: params.expectedBlobs } : {})
      })
    }
  }),
  defineMethod({
    name: 'nephdevd.migration.stageSnapshotChunk',
    permission: 'host-admin',
    share: 'not-shared',
    params: NephdevdMigrationSnapshotChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageNephdevdMigrationSnapshotChunk(params)
    }
  }),
  // A separate method, not a field on stageSnapshotChunk: an older host would strip the field and
  // stage the bytes as a snapshot.
  defineMethod({
    name: 'nephdevd.migration.stageBlobChunk',
    permission: 'host-admin',
    share: 'not-shared',
    params: NephdevdMigrationBlobChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageNephdevdMigrationBlobChunk(params)
    }
  }),
  defineMethod({
    name: 'nephdevd.migration.abortCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: NephdevdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.abortStagedNephdevdMigrationCatalog(migrationManifest(params), {
        signal: context.signal
      })
    }
  }),
  // Why a reference: a source fenced on a manifest no request can carry must still be releasable.
  defineMethod({
    name: 'nephdevd.migration.abortCatalogByReference',
    permission: 'host-admin',
    share: 'not-shared',
    params: NephdevdMigrationCatalogReferenceParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.abortStagedNephdevdMigrationCatalogByReference(params, {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'nephdevd.migration.catalogState',
    permission: 'host-admin',
    share: 'not-shared',
    params: NephdevdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.getNephdevdMigrationCatalogState(migrationManifest(params))
    }
  })
]

function migrationManifest(params: z.infer<typeof NephdevdMigrationCatalogParams>) {
  const manifest = parseNephdevdMigrationManifest(params.manifest)
  // Raw, not parsed: parsing drops fields this host predates, which a newer client signed.
  assertNephdevdMigrationManifestDigest(params.manifest)
  assertNephdevdMigrationSourceServedHere(manifest.source)
  return manifest
}

function requireMigrationRuntimeClient(context: RpcContext): void {
  if (context.clientKind !== 'runtime' || !context.pairedDeviceId) {
    throw new Error('nephdevd_migration_runtime_client_required')
  }
}
