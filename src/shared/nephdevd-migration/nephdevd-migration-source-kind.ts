/** Legacy SSH omits source.kind to preserve signed bytes/digests. Other kinds must set kind and omit sshTargetId:
 * older destinations strip unknown fields, then fail parsing instead of importing a non-SSH source as SSH. */
import type {
  NephdevdMigrationLocalWslManifestSource,
  NephdevdMigrationManifestSource,
  NephdevdMigrationSshManifestSource
} from './nephdevd-migration-manifest'
import { NEPHDEVD_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY } from '../remote-runtime/protocol/nephdevd-runtime-capabilities'

export const NEPHDEVD_MIGRATION_SSH_RELAY_SOURCE_KIND = 'ssh-relay' as const

/** Non-SSH kinds and the destination capability that proves a destination parses each one. */
export const NEPHDEVD_MIGRATION_SOURCE_KIND_CAPABILITIES = {
  'local-wsl': NEPHDEVD_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY
} as const

export type NephdevdMigrationNonSshSourceKind = keyof typeof NEPHDEVD_MIGRATION_SOURCE_KIND_CAPABILITIES
export type NephdevdMigrationSourceKind =
  | typeof NEPHDEVD_MIGRATION_SSH_RELAY_SOURCE_KIND
  | NephdevdMigrationNonSshSourceKind

export const NEPHDEVD_MIGRATION_SOURCE_KIND_UNKNOWN = 'nephdevd_migration_source_kind_unknown'

/** A manifest source as it travels: this build may not know every field a newer peer signed. */
export type NephdevdMigrationWireSource = Readonly<Record<string, unknown>>

export function nephdevdMigrationManifestSourceKind(
  source: NephdevdMigrationWireSource
): NephdevdMigrationSourceKind {
  if (source.kind === undefined) {
    return NEPHDEVD_MIGRATION_SSH_RELAY_SOURCE_KIND
  }
  // An explicit 'ssh-relay' is refused too: SSH has exactly one encoding, so one digest.
  if (isNonSshSourceKind(source.kind)) {
    return source.kind
  }
  throw new Error(NEPHDEVD_MIGRATION_SOURCE_KIND_UNKNOWN)
}

function isNonSshSourceKind(kind: unknown): kind is NephdevdMigrationNonSshSourceKind {
  return typeof kind === 'string' && Object.hasOwn(NEPHDEVD_MIGRATION_SOURCE_KIND_CAPABILITIES, kind)
}

/** The capability a destination must advertise before it may see this source; null for SSH. */
export function requiredNephdevdMigrationSourceCapability(
  source: NephdevdMigrationWireSource
): string | null {
  const kind = nephdevdMigrationManifestSourceKind(source)
  return kind === NEPHDEVD_MIGRATION_SSH_RELAY_SOURCE_KIND
    ? null
    : NEPHDEVD_MIGRATION_SOURCE_KIND_CAPABILITIES[kind]
}

export function isNephdevdMigrationLocalWslSource(
  source: NephdevdMigrationManifestSource
): source is NephdevdMigrationLocalWslManifestSource {
  return 'kind' in source && source.kind === 'local-wsl'
}

/** For the SSH conversion's own steps: a WSL manifest reaching them is a bug, never a fallback. */
export function requireNephdevdMigrationSshSource(
  source: NephdevdMigrationManifestSource
): NephdevdMigrationSshManifestSource {
  if (isNephdevdMigrationLocalWslSource(source)) {
    throw new Error('nephdevd_migration_source_not_ssh')
  }
  return source
}
