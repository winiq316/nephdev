/** Check every blob kind against destination capabilities before uploading. Resume from staged offsets and confirm lost acknowledgements by re-reading state; never assume delivery or silently omit unsupported data. */
import {
  NEPHDEVD_MIGRATION_BLOB_CHUNK_BYTES,
  type NephdevdMigrationBlobChunkRequest,
  type NephdevdMigrationBlobChunkResult,
  type NephdevdMigrationBlobDescriptor,
  assertNephdevdMigrationBlobSet,
  findUnsupportedMigrationBlobKind,
  nephdevdMigrationBlobIdentity,
  nephdevdMigrationBlobKindUnsupportedBlocker,
  sameNephdevdMigrationBlob
} from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import type {
  NephdevdMigrationCatalogState,
  NephdevdMigrationManifest
} from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'

export type NephdevdMigrationBlobSource = {
  /** Return the descriptor's exact hashed bytes at offset, up to maxBytes. */
  readChunk: (
    descriptor: NephdevdMigrationBlobDescriptor,
    offset: number,
    maxBytes: number
  ) => Promise<Buffer>
}

export type NephdevdMigrationBlobDestination = {
  readCapabilities: () => Promise<readonly string[]>
  readState: (manifest: NephdevdMigrationManifest) => Promise<NephdevdMigrationCatalogState>
  stageChunk: (request: NephdevdMigrationBlobChunkRequest) => Promise<NephdevdMigrationBlobChunkResult>
}

/** Serve exported bytes, refusing any descriptor they were not exported as. */
export function exportedNephdevdMigrationBlobSource(
  blobs: readonly { descriptor: NephdevdMigrationBlobDescriptor; bytes: Buffer }[]
): NephdevdMigrationBlobSource {
  return {
    readChunk: async (descriptor, offset, maxBytes) => {
      const blob = blobs.find((entry) => sameNephdevdMigrationBlob(entry.descriptor, descriptor))
      if (!blob) {
        throw new Error(`nephdevd_migration_source_blob_changed:${descriptor.blobKind}`)
      }
      return blob.bytes.subarray(offset, offset + maxBytes)
    }
  }
}

type NephdevdMigrationBlobTransfer = {
  source: NephdevdMigrationBlobSource
  manifest: NephdevdMigrationManifest
  blobs: readonly NephdevdMigrationBlobDescriptor[]
  destination: NephdevdMigrationBlobDestination
}

type StagedCatalogState = Extract<NephdevdMigrationCatalogState, { state: 'staged' }>

export async function transferNephdevdMigrationBlobs(
  transfer: NephdevdMigrationBlobTransfer
): Promise<void> {
  if (transfer.blobs.length === 0) {
    return
  }
  assertNephdevdMigrationBlobSet(transfer.blobs)
  const unsupported = findUnsupportedMigrationBlobKind(
    transfer.blobs,
    await transfer.destination.readCapabilities()
  )
  if (unsupported) {
    throw new Error(nephdevdMigrationBlobKindUnsupportedBlocker(unsupported))
  }
  const offsets = receivedOffsets(transfer, await readStagedState(transfer))
  for (const blob of transfer.blobs) {
    let offset = offsets.get(nephdevdMigrationBlobIdentity(blob)) ?? 0
    while (offset < blob.byteLength) {
      const bytes = await transfer.source.readChunk(
        blob,
        offset,
        Math.min(NEPHDEVD_MIGRATION_BLOB_CHUNK_BYTES, blob.byteLength - offset)
      )
      if (
        bytes.length === 0 ||
        bytes.length > NEPHDEVD_MIGRATION_BLOB_CHUNK_BYTES ||
        offset + bytes.length > blob.byteLength
      ) {
        throw new Error(`nephdevd_migration_source_blob_changed:${blob.blobKind}`)
      }
      const request: NephdevdMigrationBlobChunkRequest = {
        migrationId: transfer.manifest.migrationId,
        manifestSha256: transfer.manifest.manifestSha256,
        blob: { ...blob },
        offset,
        bytesBase64: bytes.toString('base64')
      }
      offset = await stageChunkWithRecovery(transfer, request, offset + bytes.length)
    }
  }
  assertAllReceived(transfer, await readStagedState(transfer))
}

async function readStagedState(transfer: NephdevdMigrationBlobTransfer): Promise<StagedCatalogState> {
  const state = await transfer.destination.readState(transfer.manifest)
  if (state.state !== 'staged') {
    throw new Error('nephdevd_migration_blob_catalog_not_staged')
  }
  return state
}

function receivedOffsets(
  transfer: NephdevdMigrationBlobTransfer,
  state: StagedCatalogState
): Map<string, number> {
  const wanted = new Map(transfer.blobs.map((blob) => [nephdevdMigrationBlobIdentity(blob), blob]))
  const offsets = new Map<string, number>()
  for (const upload of state.blobUploads ?? []) {
    const blob = wanted.get(nephdevdMigrationBlobIdentity(upload))
    // A reused key with different bytes is another capture; restaging would mix them.
    if (!blob || !sameNephdevdMigrationBlob(blob, upload)) {
      throw new Error(`nephdevd_migration_blob_descriptor_conflict:${upload.blobKind}`)
    }
    offsets.set(nephdevdMigrationBlobIdentity(upload), upload.receivedBytes)
  }
  return offsets
}

function assertAllReceived(transfer: NephdevdMigrationBlobTransfer, state: StagedCatalogState): void {
  const received = receivedOffsets(transfer, state)
  for (const blob of transfer.blobs) {
    if (received.get(nephdevdMigrationBlobIdentity(blob)) !== blob.byteLength) {
      throw new Error(`nephdevd_migration_blob_transfer_incomplete:${blob.blobKind}`)
    }
  }
}

async function stageChunkWithRecovery(
  transfer: NephdevdMigrationBlobTransfer,
  request: NephdevdMigrationBlobChunkRequest,
  expectedOffset: number
): Promise<number> {
  try {
    const result = await transfer.destination.stageChunk(request)
    if (result.receivedBytes !== expectedOffset) {
      throw new Error('nephdevd_migration_blob_ack_invalid')
    }
    return result.receivedBytes
  } catch (error) {
    try {
      const observed = await transfer.destination.readState(transfer.manifest)
      const received =
        observed.state === 'staged'
          ? observed.blobUploads?.find(
              (entry) =>
                nephdevdMigrationBlobIdentity(entry) === nephdevdMigrationBlobIdentity(request.blob)
            )?.receivedBytes
          : undefined
      if (received === expectedOffset) {
        return received
      }
    } catch {
      // Unverifiable chunks retain the original failure.
    }
    throw error
  }
}
