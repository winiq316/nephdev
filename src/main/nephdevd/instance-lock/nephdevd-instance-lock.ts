// Lock before profile load to prevent concurrent writers; terminal daemons own separate endpoints
// and deliberately survive runtime lock release and restart.
import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import {
  compareNephdevdProcessIdentity,
  readNephdevdProcessIncarnation,
  readNephdevdProcessName,
  readNephdevdProcessStartedAtMs,
  type NephdevdProcessIdentityVerdict,
  type NephdevdProcessIncarnation
} from './nephdevd-process-start-time'
import {
  assertNephdevdDataRootIsPrivate,
  NephdevdInstanceLockError,
  type NephdevdDataRootPrivacyHooks
} from './nephdevd-data-root-privacy'
import {
  hasErrorCode,
  isProcessAlive
} from '../../daemon/endpoint/identity/daemon-process-inspection'
import { profileStateAccessMachineIdentity } from '../../persistence/profile-state/access/profile-state-access-identity'
import { nephdevdDataRootIsOnLocalDisk } from './nephdevd-data-root-locality'
import type { NephdevdReclaimHintRuntime } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stale-lock-reclaim'
import { reclaimedUnexpectedExit } from '../host-lifecycle/nephdevd-unexpected-exit'
import type { NephdevdUnexpectedExit } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-unexpected-exit'
import {
  nephdevdLockHolderLocality,
  nephdevdLockHolderUnverifiableError
} from './nephdevd-lock-holder-locality'
import {
  nephdevdLockPeer,
  nephdevdLockSelf,
  nephdevdPeerIsLiveCloneMachine
} from './nephdevd-lock-clone-machine'
import {
  MAX_NEPHDEVD_LOCK_BYTES,
  readBoundedLockFile,
  reclaimAndPublish,
  unlinkQuietly,
  type NephdevdLockRecoveryOwner
} from './nephdevd-instance-lock-reclaim'
import {
  describeLockHolder,
  parseNephdevdInstanceLockRecord,
  type NephdevdLockRecord
} from './nephdevd-instance-lock-record'
import { holdNephdevdInstanceLock, type NephdevdInstanceLock } from './nephdevd-instance-lock-hold'

export const NEPHDEVD_LOCK_FILE_NAME = 'nephdevd.lock'
// Allow old torn writes time to complete before treating garbled records as abandoned.
const GARBLED_LOCK_GRACE_MS = 10_000

export type NephdevdInstanceLockHooks = NephdevdDataRootPrivacyHooks & {
  identity?: () => string
  version?: () => string
  now?: () => Date
  /** EPERM still proves the process exists. */
  processIsAlive?: (pid: number) => boolean
  startedAtMs?: (pid: number) => number | null
  incarnation?: (pid: number) => NephdevdProcessIncarnation | null
  ownerUid?: (pid: number) => number | null
  processName?: (pid: number) => string | null
  /** Only differs can reject a live PID’s identity. */
  holderIdentity?: (record: NephdevdLockRecord) => NephdevdProcessIdentityVerdict
  /** Desktop callers must first hold Electron’s single-instance lock to reclaim desktop records. */
  role?: 'nephdevd' | 'desktop'
  /** Tighten and verify data-root permissions; defaults to on for the nephdevd role only. */
  enforcePrivateDataRoot?: boolean
  machineIdentity?: () => string | null
  /** Establishes locality for legacy machine-less records. */
  dataRootIsOnLocalDisk?: (dataRoot: string) => boolean
  /** Explicit stale-reclaim confirmation permits judging otherwise unverifiable PIDs locally. */
  reclaimConfirmed?: (record: NephdevdLockRecord, role: 'holder' | 'recovery-owner') => boolean
  reclaimHintRuntime?: NephdevdReclaimHintRuntime | null
  bootStartedAtMs?: () => number | null
  /** Another process now holds the lock, so this one no longer has the data root to itself. */
  onExclusivityLost?: () => void
}

function defaultIdentity(): string {
  // POSIX names can repeat across containers; filesystem permissions enforce numeric UIDs.
  return process.platform === 'win32'
    ? (userInfo().username ?? 'unknown')
    : String(process.getuid?.() ?? 'unknown')
}

/** Reclaim dead holders only; preserve live or foreign-identity ownership. */
export function acquireNephdevdInstanceLock(
  dataRoot: string,
  hooks: NephdevdInstanceLockHooks = {}
): NephdevdInstanceLock {
  const identity = (hooks.identity ?? defaultIdentity)()
  const isAlive = hooks.processIsAlive ?? isProcessAlive
  const readStartedAt = hooks.startedAtMs ?? readNephdevdProcessStartedAtMs
  const readIncarnation = hooks.incarnation ?? readNephdevdProcessIncarnation
  const holderIdentity =
    hooks.holderIdentity ??
    ((holder: NephdevdLockRecord) =>
      compareNephdevdProcessIdentity(holder.pid, holder, {
        startedAtMs: readStartedAt,
        incarnation: readIncarnation,
        ownerUid: hooks.ownerUid,
        platform: hooks.platform
      }))

  try {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 })
  } catch (error) {
    throw new NephdevdInstanceLockError(
      'nephdevd_data_root_unusable',
      `Cannot create the nephdevd data root ${dataRoot}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  // Desktop profiles retain existing permissions; nephdevd tightens its own roots.
  if (hooks.enforcePrivateDataRoot ?? (hooks.role ?? 'nephdevd') === 'nephdevd') {
    assertNephdevdDataRootIsPrivate(dataRoot, hooks)
  }

  const lockPath = join(dataRoot, NEPHDEVD_LOCK_FILE_NAME)
  const machineIdentity = (hooks.machineIdentity ?? profileStateAccessMachineIdentity)()
  const record: NephdevdLockRecord = {
    pid: process.pid,
    startedAtMs: readStartedAt(process.pid),
    ...readIncarnation(process.pid),
    identity,
    version: (hooks.version ?? (() => process.env.NEPHDEV_VERSION ?? 'unknown'))(),
    acquiredAt: (hooks.now ?? (() => new Date()))().toISOString(),
    nonce: randomUUID(),
    role: hooks.role ?? 'nephdevd',
    ...(machineIdentity ? { machineIdentity } : {}),
    host: hostname()
  }
  const serialized = JSON.stringify(record)
  const platform = hooks.platform ?? process.platform
  const self = nephdevdLockSelf(record, Date.parse(record.acquiredAt), hooks.bootStartedAtMs?.())

  // Stage then hard-link so canonical records are always complete and never overwrite a holder.
  const publishContents = (contents: string): boolean => {
    const staged = `${lockPath}.staged-${process.pid}-${randomUUID()}`
    try {
      writeFileSync(staged, contents, { flag: 'wx', mode: 0o600 })
      linkSync(staged, lockPath)
      return true
    } catch (error) {
      if (hasErrorCode(error, 'EEXIST')) {
        return false
      }
      throw new NephdevdInstanceLockError(
        'nephdevd_data_root_unusable',
        `Cannot write the nephdevd instance lock ${lockPath}: ${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      unlinkQuietly(staged)
    }
  }
  const publish = (): boolean => publishContents(serialized)

  const lockFor = (
    previousUnexpectedExit: NephdevdUnexpectedExit | null = null,
    reclaimedContents?: string
  ): NephdevdInstanceLock =>
    holdNephdevdInstanceLock(lockPath, record, publish, {
      previousUnexpectedExit,
      restoreReclaimedRecord: reclaimedContents
        ? () => {
            try {
              publishContents(reclaimedContents)
            } catch {
              // Losing the notice is better than failing the caller's release.
            }
          }
        : undefined,
      onExclusivityLost: hooks.onExclusivityLost ?? (() => {})
    })
  if (publish()) {
    return lockFor()
  }

  const dataRootIsLocal = (): boolean =>
    (hooks.dataRootIsOnLocalDisk ?? nephdevdDataRootIsOnLocalDisk)(dataRoot)
  const judgedHere = (holder: NephdevdLockRecord, role: 'holder' | 'recovery-owner'): boolean => {
    const peer = nephdevdLockPeer(holder, role === 'holder' ? lockPath : null)
    const locality = nephdevdLockHolderLocality(peer, self, dataRootIsLocal, platform)
    return (
      locality === 'local' || (locality === 'unknown' && !!hooks.reclaimConfirmed?.(holder, role))
    )
  }
  const recoveryOwner: NephdevdLockRecoveryOwner = {
    record: serialized,
    exited: (ownerRecord) => {
      const owner = parseNephdevdInstanceLockRecord(ownerRecord)
      return Boolean(
        owner &&
        owner.identity === identity &&
        judgedHere(owner, 'recovery-owner') &&
        (!isAlive(owner.pid) || holderIdentity(owner) === 'differs')
      )
    }
  }

  const existingContents = readBoundedLockFile(lockPath)
  if (existingContents === null) {
    // Unreadable records cannot prove their holder exited.
    throw new NephdevdInstanceLockError(
      'nephdevd_instance_lock_unreadable',
      `The nephdevd instance lock at ${lockPath} is unreadable or larger than ` +
        `${MAX_NEPHDEVD_LOCK_BYTES} bytes. Refusing to reclaim it without proof that its holder ` +
        'has exited. Stop nephdevd and remove the stale lock manually.'
    )
  }
  const existing = parseNephdevdInstanceLockRecord(existingContents)
  if (!existing) {
    // Old torn writes become reclaimable only after the writer grace period.
    if (garbledLockIsAbandoned(lockPath)) {
      reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
      return lockFor()
    }
    throw new NephdevdInstanceLockError(
      'nephdevd_instance_lock_held',
      `The nephdevd instance lock at ${lockPath} is still being written by another process. Retry.`
    )
  }
  if (existing.identity !== identity) {
    throw new NephdevdInstanceLockError(
      'nephdevd_instance_lock_foreign_identity',
      `The nephdevd data root ${dataRoot} is locked by identity ${existing.identity} (pid ` +
        `${existing.pid}); this process runs as ${identity}. Two identities sharing one data ` +
        'root corrupts it. Give each its own NEPHDEV_USER_DATA.'
    )
  }
  const holder = nephdevdLockPeer(existing, lockPath)
  if (!judgedHere(existing, 'holder')) {
    // Foreign/unverifiable PIDs prove neither absence nor reuse here.
    throw nephdevdLockHolderUnverifiableError({
      holder: `${describeLockHolder(existing)} (pid ${existing.pid}, started ${existing.acquiredAt})`,
      foreign: nephdevdLockHolderLocality(holder, self, dataRootIsLocal, platform) === 'foreign',
      ...(nephdevdPeerIsLiveCloneMachine(holder, self, dataRootIsLocal, platform)
        ? { cloneMachine: { role: hooks.role ?? 'nephdevd' } }
        : {}),
      dataRoot,
      lockPath,
      hintRuntime:
        hooks.reclaimHintRuntime !== undefined
          ? hooks.reclaimHintRuntime
          : hooks.role === 'desktop'
            ? null
            : { execPath: process.execPath, entry: process.argv[1] }
    })
  }
  // Electron’s already-held lock proves other desktop instances absent despite PID reuse.
  const staleDesktopRecord = hooks.role === 'desktop' && existing.role === 'desktop'
  const verdict = staleDesktopRecord || !isAlive(existing.pid) ? null : holderIdentity(existing)
  if (verdict === 'unproven' && !existing.bootId) {
    throw possiblyReusedPidError(lockPath, existing, hooks.processName ?? readNephdevdProcessName)
  }
  if (verdict !== null && verdict !== 'differs') {
    throw new NephdevdInstanceLockError(
      'nephdevd_instance_lock_held',
      `${describeLockHolder(existing)} (pid ${existing.pid}, started ` +
        `${existing.acquiredAt || 'unknown'}) already owns the data root ${dataRoot}. Stop it ` +
        'before starting another, or use a different NEPHDEV_USER_DATA.'
    )
  }
  reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
  return lockFor(reclaimedUnexpectedExit(existing, record, self.bootStartedAtMs), existingContents)
}

function possiblyReusedPidError(
  lockPath: string,
  existing: NephdevdLockRecord,
  processName: (pid: number) => string | null
): NephdevdInstanceLockError {
  const name = processName(existing.pid)
  const holder = existing.role === 'desktop' ? 'the NephDev desktop app' : 'nephdevd'
  return new NephdevdInstanceLockError(
    'nephdevd_instance_lock_held',
    `The nephdevd instance lock at ${lockPath} names pid ${existing.pid}, which is still running ` +
      `(as ${name ? `"${name}"` : 'an unknown program'}). This lock, written by ${holder} at ` +
      `${existing.acquiredAt}, does not record which boot it came from, so NephDev cannot tell ` +
      `whether that process is still ${holder} or an unrelated program that reused the PID. ` +
      `If you are sure ${holder} is not running for this data root, delete ${lockPath} and ` +
      'try again, or use a different NEPHDEV_USER_DATA.'
  )
}

function garbledLockIsAbandoned(lockPath: string): boolean {
  try {
    return Date.now() - statSync(lockPath).mtimeMs > GARBLED_LOCK_GRACE_MS
  } catch {
    return false
  }
}
