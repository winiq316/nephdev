// The manifest omits blobs; descriptor filenames make staged uploads resumable after restart.
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  NEPHDEVD_MIGRATION_BLOB_KINDS,
  assertNephdevdMigrationBlobSet,
  decodeNephdevdMigrationBlobChunk,
  nephdevdMigrationBlobIdentity,
  parseNephdevdMigrationBlobDescriptor,
  sameNephdevdMigrationBlob,
  type NephdevdMigrationBlobChunkRequest,
  type NephdevdMigrationBlobChunkResult,
  type NephdevdMigrationBlobDescriptor,
  type NephdevdMigrationBlobKind,
  type NephdevdMigrationBlobUploadState
} from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import type { NephdevdMigrationManifest } from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  appendNephdevdMigrationStagedChunk,
  ensureNephdevdMigrationDirectory,
  inspectNephdevdMigrationFinalFile,
  linkNephdevdMigrationStagedFile,
  nephdevdMigrationFileMatches,
  nephdevdMigrationStagedFileSize,
  nephdevdMigrationStagingDirectory,
  nephdevdMigrationStagingKey,
  pruneNephdevdMigrationKeyedDirectories,
  pruneNephdevdMigrationStagingDirectories,
  removeNephdevdMigrationStagingDirectory,
  requireStagedNephdevdMigrationManifest,
  type NephdevdMigrationRequestIdentity
} from './nephdevd-migration-staged-file'

const RECEIVED_DIRECTORY = 'received'
const STAGED_BLOB_NAME = /^([^.]+)\.([a-f0-9]{64})\.([1-9][0-9]*)\.part$/

type NephdevdMigrationBlobName = Pick<NephdevdMigrationBlobDescriptor, 'blobKind' | 'key'>

type ReceivedBlobPathResolver = (
  root: string,
  manifest: NephdevdMigrationRequestIdentity,
  descriptor: NephdevdMigrationBlobName
) => string

const receivedDirectoryPath: ReceivedBlobPathResolver = (root, manifest, descriptor) =>
  join(receivedBlobsDirectory(root, manifest), descriptor.blobKind, descriptor.key)

const RECEIVED_BLOB_DESTINATIONS: Record<NephdevdMigrationBlobKind, ReceivedBlobPathResolver> = {
  'terminal-restore-hints': receivedDirectoryPath,
  'shell-history': receivedDirectoryPath,
  'agent-session-records': receivedDirectoryPath,
  'terminal-history': receivedDirectoryPath,
  'automation-run-history': receivedDirectoryPath
}

export function getNephdevdMigrationReceivedBlobPath(
  root: string,
  manifest: NephdevdMigrationRequestIdentity,
  descriptor: NephdevdMigrationBlobName
): string {
  return RECEIVED_BLOB_DESTINATIONS[descriptor.blobKind](root, manifest, descriptor)
}

export function listNephdevdMigrationReceivedBlobNames(
  root: string,
  manifest: NephdevdMigrationRequestIdentity,
  blobKind: NephdevdMigrationBlobKind
): string[] {
  return readDirectory(join(receivedBlobsDirectory(root, manifest), blobKind))
}

export type NephdevdMigrationBlobChunkStaging = {
  stagedManifest: NephdevdMigrationManifest | null
  root: string
  request: NephdevdMigrationBlobChunkRequest
}

export function stageNephdevdMigrationBlobChunk(
  args: NephdevdMigrationBlobChunkStaging
): NephdevdMigrationBlobChunkResult {
  const manifest = requireStagedNephdevdMigrationManifest(
    args.stagedManifest,
    args.request,
    'nephdevd_migration_blob_catalog_not_staged'
  )
  const descriptor = parseNephdevdMigrationBlobDescriptor(args.request.blob)
  const bytes = decodeNephdevdMigrationBlobChunk(args.request.bytesBase64)
  const staged = stagedBlobDescriptors(args.root, manifest)
  const existing = staged.find(
    (entry) => nephdevdMigrationBlobIdentity(entry) === nephdevdMigrationBlobIdentity(descriptor)
  )
  if (existing && !sameNephdevdMigrationBlob(existing, descriptor)) {
    // Replacing staged bytes requires abort and restage.
    throw new Error(`nephdevd_migration_blob_descriptor_conflict:${descriptor.blobKind}`)
  }
  if (!existing) {
    assertNephdevdMigrationBlobSet([...staged, descriptor])
  }
  const path = stagedBlobPath(args.root, manifest, descriptor)
  ensureNephdevdMigrationDirectory(dirname(path))
  const receivedBytes = appendNephdevdMigrationStagedChunk({
    channel: 'blob',
    path,
    offset: args.request.offset,
    bytes,
    byteLength: descriptor.byteLength
  })
  return {
    migrationId: args.request.migrationId,
    manifestSha256: args.request.manifestSha256,
    blobKind: descriptor.blobKind,
    key: descriptor.key,
    receivedBytes
  }
}

export function inspectNephdevdMigrationBlobUploads(
  manifest: NephdevdMigrationManifest,
  root: string
): NephdevdMigrationBlobUploadState[] | undefined {
  const uploads = stagedBlobDescriptors(root, manifest).map((descriptor) => ({
    ...descriptor,
    receivedBytes:
      inspectReceivedBlob(root, manifest, descriptor) === 'matching'
        ? descriptor.byteLength
        : nephdevdMigrationStagedFileSize(
            stagedBlobPath(root, manifest, descriptor),
            descriptor.byteLength
          )
  }))
  return uploads.length > 0 ? uploads : undefined
}

export function assertNephdevdMigrationBlobsReady(
  manifest: NephdevdMigrationManifest,
  root: string
): void {
  for (const upload of inspectNephdevdMigrationBlobUploads(manifest, root) ?? []) {
    const label = `${upload.blobKind}:${upload.key}`
    const finalStatus = inspectReceivedBlob(root, manifest, upload)
    if (finalStatus === 'conflict') {
      throw new Error(`nephdevd_migration_blob_destination_conflict:${label}`)
    }
    if (upload.receivedBytes !== upload.byteLength) {
      throw new Error(`nephdevd_migration_blob_incomplete:${label}`)
    }
    if (
      finalStatus !== 'matching' &&
      !nephdevdMigrationFileMatches(stagedBlobPath(root, manifest, upload), upload)
    ) {
      throw new Error(`nephdevd_migration_blob_digest_mismatch:${label}`)
    }
  }
}

/** Verified staged files; call after assertNephdevdMigrationBlobsReady in the same synchronous turn. */
export function stagedNephdevdMigrationBlobFiles(
  manifest: NephdevdMigrationManifest,
  root: string
): { descriptor: NephdevdMigrationBlobDescriptor; path: string }[] {
  return stagedBlobDescriptors(root, manifest).map((descriptor) => ({
    descriptor,
    path: stagedBlobPath(root, manifest, descriptor)
  }))
}

/** A blob's verified bytes, staged or already moved to received by an earlier commit attempt. */
export function readNephdevdMigrationBlob(
  manifest: NephdevdMigrationManifest,
  root: string,
  descriptor: NephdevdMigrationBlobDescriptor
): Buffer {
  for (const path of [
    stagedBlobPath(root, manifest, descriptor),
    getNephdevdMigrationReceivedBlobPath(root, manifest, descriptor)
  ]) {
    if (nephdevdMigrationFileMatches(path, descriptor)) {
      return readFileSync(path)
    }
  }
  throw new Error(`nephdevd_migration_blob_incomplete:${descriptor.blobKind}:${descriptor.key}`)
}

/** Reject missing or extra blobs, including leftovers from another capture. */
export function assertNephdevdMigrationBlobSetMatches(
  manifest: NephdevdMigrationManifest,
  root: string,
  expected: readonly NephdevdMigrationBlobDescriptor[]
): void {
  assertNephdevdMigrationBlobSet(expected)
  const wanted = new Map(expected.map((entry) => [nephdevdMigrationBlobIdentity(entry), entry]))
  const staged = stagedBlobDescriptors(root, manifest)
  const stagedIds = new Set(staged.map(nephdevdMigrationBlobIdentity))
  for (const descriptor of staged) {
    const match = wanted.get(nephdevdMigrationBlobIdentity(descriptor))
    if (!match || !sameNephdevdMigrationBlob(match, descriptor)) {
      throw blobSetMismatch(descriptor)
    }
  }
  for (const identity of receivedBlobIdentities(root, manifest)) {
    if (!wanted.has(identity)) {
      throw new Error('nephdevd_migration_blob_set_mismatch')
    }
  }
  for (const descriptor of expected) {
    // Previous commit attempts may have moved these bytes to received.
    if (
      !stagedIds.has(nephdevdMigrationBlobIdentity(descriptor)) &&
      inspectReceivedBlob(root, manifest, descriptor) !== 'matching'
    ) {
      throw blobSetMismatch(descriptor)
    }
  }
}

/** Call assertNephdevdMigrationBlobsReady in the same synchronous turn so no chunk can change verified bytes. */
export function commitNephdevdMigrationBlobs(manifest: NephdevdMigrationManifest, root: string): void {
  const directories = new Set<string>()
  for (const descriptor of stagedBlobDescriptors(root, manifest)) {
    const finalPath = getNephdevdMigrationReceivedBlobPath(root, manifest, descriptor)
    ensureNephdevdMigrationDirectory(dirname(finalPath))
    linkNephdevdMigrationStagedFile({
      stagedPath: stagedBlobPath(root, manifest, descriptor),
      finalPath,
      expected: descriptor,
      conflictError: `nephdevd_migration_blob_destination_conflict:${descriptor.blobKind}:${descriptor.key}`
    })
    directories.add(dirname(finalPath))
  }
  for (const directory of directories) {
    syncDirectoryDurablySync(directory)
  }
  removeNephdevdMigrationStagingDirectory(root, manifest)
}

/** Also remove blobs moved by a commit that never landed. */
export function abortNephdevdMigrationBlobs(manifest: NephdevdMigrationManifest, root: string): void {
  removeNephdevdMigrationStagingDirectory(root, manifest)
  rmSync(receivedBlobsDirectory(root, manifest), { recursive: true, force: true })
}

export function pruneNephdevdMigrationBlobStaging(
  stagedManifests: readonly NephdevdMigrationManifest[],
  committedMigrations: readonly NephdevdMigrationRequestIdentity[],
  root: string
): void {
  pruneNephdevdMigrationStagingDirectories(root, stagedManifests)
  pruneNephdevdMigrationKeyedDirectories(join(root, RECEIVED_DIRECTORY), [
    ...stagedManifests,
    ...committedMigrations
  ])
}

function blobSetMismatch(descriptor: NephdevdMigrationBlobDescriptor): Error {
  return new Error(`nephdevd_migration_blob_set_mismatch:${descriptor.blobKind}:${descriptor.key}`)
}

function receivedBlobIdentities(root: string, manifest: NephdevdMigrationManifest): string[] {
  const received = receivedBlobsDirectory(root, manifest)
  return NEPHDEVD_MIGRATION_BLOB_KINDS.flatMap((blobKind) =>
    readDirectory(join(received, blobKind)).map((key) =>
      nephdevdMigrationBlobIdentity({ blobKind, key })
    )
  )
}

function stagedBlobDescriptors(
  root: string,
  manifest: NephdevdMigrationManifest
): NephdevdMigrationBlobDescriptor[] {
  const staging = nephdevdMigrationStagingDirectory(root, manifest)
  const descriptors: NephdevdMigrationBlobDescriptor[] = []
  for (const blobKind of NEPHDEVD_MIGRATION_BLOB_KINDS) {
    for (const name of readDirectory(join(staging, blobKind))) {
      const match = STAGED_BLOB_NAME.exec(name)
      if (!match) {
        continue
      }
      try {
        descriptors.push(
          parseNephdevdMigrationBlobDescriptor({
            blobKind,
            key: match[1],
            sha256: match[2],
            byteLength: Number(match[3])
          })
        )
      } catch {
        // Foreign names cannot belong to the staged set.
      }
    }
  }
  return descriptors
}

function readDirectory(path: string): string[] {
  try {
    return readdirSync(path).sort()
  } catch {
    return []
  }
}

function inspectReceivedBlob(
  root: string,
  manifest: NephdevdMigrationManifest,
  descriptor: NephdevdMigrationBlobDescriptor
): 'absent' | 'matching' | 'conflict' {
  return inspectNephdevdMigrationFinalFile(
    getNephdevdMigrationReceivedBlobPath(root, manifest, descriptor),
    descriptor
  )
}

function receivedBlobsDirectory(root: string, manifest: NephdevdMigrationRequestIdentity): string {
  return join(root, RECEIVED_DIRECTORY, nephdevdMigrationStagingKey(manifest))
}

function stagedBlobPath(
  root: string,
  manifest: NephdevdMigrationManifest,
  descriptor: NephdevdMigrationBlobDescriptor
): string {
  return join(
    nephdevdMigrationStagingDirectory(root, manifest),
    descriptor.blobKind,
    `${descriptor.key}.${descriptor.sha256}.${descriptor.byteLength}.part`
  )
}
