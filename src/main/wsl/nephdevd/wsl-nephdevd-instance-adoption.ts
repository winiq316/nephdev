/** Adopt serving unrecorded nephdevd under the activation fence only when lock, readiness and installed build identify the same process. Never kill it without census; launching another loses the instance lock. Normal update admission handles version changes. */
import { NEPHDEVD_LOCK_FILE_NAME } from '../../nephdevd/instance-lock/nephdevd-instance-lock'
import {
  parseNephdevdInstanceLockRecord,
  type NephdevdLockRecord
} from '../../nephdevd/instance-lock/nephdevd-instance-lock-record'
import { compareNephdevdProcessIdentity } from '../../nephdevd/instance-lock/nephdevd-process-start-time'
import type { NephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-record'
import {
  readNephdevdActivationRecord,
  writeNephdevdActivationRecord
} from '../../managed-server/activation/nephdevd-activation-record-store'
import { evaluateNephdevdActivation } from '../../managed-server/activation/nephdevd-activation-gate'
import { withNephdevdActivationLock } from '../../managed-server/activation/nephdevd-activation-lock'
import { sameNephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-transaction'
import { readNephdevdActivationTransaction } from '../../managed-server/activation/nephdevd-activation-transaction-store'
import { readRemoteNephdevdManagedStopTarget } from '../../managed-server/lifecycle/nephdevd-managed-remote-stop'
import {
  nephdevdSlotDir,
  resolveNephdevdSlotIdentity,
  type NephdevdSlotOptions
} from '../../managed-server/activation/nephdevd-recovery-slot'
import { NEPHDEVD_PID_FILENAME } from '../../managed-server/install/nephdevd-remote-host-support'
import {
  parseNephdevdReadinessWaitOutput,
  readNephdevdReadinessNowCommand
} from '../../managed-server/install/nephdevd-remote-readiness-wait'
import { readBoundedNephdevdRemoteRecord } from '../../managed-server/install/nephdevd-remote-record-file'
import { execNephdevdRemote } from '../../managed-server/install/nephdevd-remote-runtime-control'
import {
  NEPHDEVD_INSTALL_MODEL,
  remoteInstallDirName,
  remoteInstallVersionDirRegex
} from '../../managed-server/install/remote-install-model'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import {
  readWslGuestIdentity,
  wslGuestNephdevdIncarnation,
  type WslGuestIdentity
} from '../execution/wsl-guest-process-identity'
import type { WslNephdevdInstanceLockRead } from './wsl-nephdevd-connect-state-snapshot'

const LOCK_RECORD_MAX_BYTES = 64 * 1024
const UNRECORDED_NEPHDEVD_CODE = 'wsl_nephdevd_unrecorded_instance_unverifiable'

export type WslNephdevdAdoption =
  | { outcome: 'none' }
  | { outcome: 'adopted'; version: string; pid: number; record: NephdevdActivationRecord }

export class WslNephdevdUnrecordedInstanceError extends Error {
  readonly code = UNRECORDED_NEPHDEVD_CODE
  constructor(message: string) {
    super(message)
    this.name = 'WslNephdevdUnrecordedInstanceError'
  }
}

type LockHolder = { pid: number; version: string }

async function readLiveLockHolder(
  slot: NephdevdSlotOptions,
  preRead?: WslNephdevdInstanceLockRead
): Promise<LockHolder | null> {
  const lockPath = joinRemotePath(slot.host, slot.userDataDir, NEPHDEVD_LOCK_FILE_NAME)
  const read =
    preRead ?? (await readBoundedNephdevdRemoteRecord(slot, lockPath, LOCK_RECORD_MAX_BYTES))
  const lock = read.state === 'present' ? parseNephdevdInstanceLockRecord(read.raw) : null
  // Desktop-role or malformed locks identify no nephdevd to adopt.
  if (!lock || lock.role === 'desktop') {
    return null
  }
  // Adopt only proven-live holders; otherwise let the host's instance lock arbitrate launch.
  // The snapshot's identity counts only if it was read for this same pid.
  const known =
    preRead?.state === 'present' && preRead.holder?.pid === lock.pid ? preRead.holder.guest : null
  return (await lockHolderLiveness(slot, lock, known)) === 'live'
    ? { pid: lock.pid, version: lock.version }
    : null
}

type LockHolderLiveness = 'live' | 'unverifiable' | 'exited'

/** A PID is no identity after a distro restart reuses it: the lock's boot id and start ticks are. */
async function lockHolderLiveness(
  slot: NephdevdSlotOptions,
  lock: NephdevdLockRecord,
  known: WslGuestIdentity | null = null
): Promise<LockHolderLiveness> {
  const guest = known ?? (await readWslGuestIdentity(slot.conn, lock.pid))
  if (!guest) {
    return 'unverifiable'
  }
  const incarnation = wslGuestNephdevdIncarnation(guest)
  // The guest answered, and no process has that PID.
  if (!incarnation) {
    return 'exited'
  }
  // Compare boot IDs case-insensitively because readers normalize them.
  const recorded = lock.bootId ? { ...lock, bootId: lock.bootId.toLowerCase() } : lock
  const verdict = compareNephdevdProcessIdentity(lock.pid, recorded, {
    incarnation: () => incarnation,
    // Ignore wall-clock starts: guest clocks jump after host sleep.
    startedAtMs: () => null,
    platform: 'linux'
  })
  return verdict === 'matches' ? 'live' : verdict === 'differs' ? 'exited' : 'unverifiable'
}

async function readSlotPid(slot: NephdevdSlotOptions, version: string): Promise<number | null> {
  const pidFile = joinRemotePath(slot.host, nephdevdSlotDir(slot, version), NEPHDEVD_PID_FILENAME)
  const raw = await execNephdevdRemote(slot, `cat ${quotePosixShell(pidFile)} 2>/dev/null || true`)
  const pid = Number.parseInt(raw.trim(), 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

/** The holder's slot must publish readiness for this pid, from the build installed there. */
async function proveHolderServesItsSlot(slot: NephdevdSlotOptions, holder: LockHolder): Promise<void> {
  const label = `An nephdevd (pid ${holder.pid}, ${holder.version}) is running in this distro but is not the recorded one`
  const dirName = remoteInstallDirName(NEPHDEVD_INSTALL_MODEL, holder.version)
  if (!remoteInstallVersionDirRegex(NEPHDEVD_INSTALL_MODEL).test(dirName)) {
    throw new WslNephdevdUnrecordedInstanceError(`${label}, and its version is not a slot name.`)
  }
  const target = await readRemoteNephdevdManagedStopTarget(slot, holder.version)
  if (target.state !== 'ready' || target.context.instance.pid !== holder.pid) {
    throw new WslNephdevdUnrecordedInstanceError(
      `${label}, and it cannot be identified: ${target.state === 'refused' ? target.reason : 'its readiness names another process.'}`
    )
  }
  const identity = await resolveNephdevdSlotIdentity(slot, holder.version)
  const readiness = parseNephdevdReadinessWaitOutput(
    slot.host,
    await execNephdevdRemote(slot, readNephdevdReadinessNowCommand(slot.host, identity.remoteDir))
  )
  const verdict = evaluateNephdevdActivation(
    readiness.state === 'ready' ? readiness.readiness : null,
    {
      buildHash: identity.buildHash,
      fullVersion: identity.version
    }
  )
  if (verdict.decision === 'reject') {
    throw new WslNephdevdUnrecordedInstanceError(`${label}, and ${verdict.reason}`)
  }
}

function adoptedRecord(
  record: NephdevdActivationRecord,
  version: string,
  now: Date
): NephdevdActivationRecord {
  if (record.active === version) {
    return record
  }
  const { activeAppVersion, previousAppVersion: _previousAppVersion, ...rest } = record
  return {
    ...rest,
    active: version,
    previous: record.active ?? record.previous,
    ...(record.active && activeAppVersion ? { previousAppVersion: activeAppVersion } : {}),
    activatedAt: now.toISOString(),
    // Prelaunch snapshot belongs to another activation; rollback must not restore it.
    snapshot: null
  }
}

/** Adopt lock owners missing from record/pid file only with proof; otherwise refuse rather than launch into an occupied instance lock. */
export async function adoptUnrecordedWslNephdevd(
  slot: NephdevdSlotOptions,
  record: NephdevdActivationRecord,
  now: () => Date = () => new Date(),
  /** This connect's snapshot of the lock; the fenced re-check below always reads the host. */
  preReadLock?: WslNephdevdInstanceLockRead
): Promise<WslNephdevdAdoption> {
  const holder = await readLiveLockHolder(slot, preReadLock)
  if (!holder) {
    return { outcome: 'none' }
  }
  if (
    record.active === holder.version &&
    (await readSlotPid(slot, holder.version)) === holder.pid
  ) {
    return { outcome: 'none' }
  }
  await proveHolderServesItsSlot(slot, holder)
  return withNephdevdActivationLock(
    slot,
    async () => {
      const current = await readNephdevdActivationRecord(slot)
      if (!sameNephdevdActivationRecord(current, record)) {
        throw new WslNephdevdUnrecordedInstanceError(
          'The activation record changed while an unrecorded nephdevd was being adopted. Retry.'
        )
      }
      if (await readNephdevdActivationTransaction(slot)) {
        throw new WslNephdevdUnrecordedInstanceError(
          'An interrupted activation is pending, so an unrecorded nephdevd cannot be adopted yet.'
        )
      }
      const again = await readLiveLockHolder(slot)
      if (again?.pid !== holder.pid || again.version !== holder.version) {
        throw new WslNephdevdUnrecordedInstanceError(
          'The unrecorded nephdevd changed while it was being adopted. Retry.'
        )
      }
      const pidFile = joinRemotePath(
        slot.host,
        nephdevdSlotDir(slot, holder.version),
        NEPHDEVD_PID_FILENAME
      )
      await execNephdevdRemote(
        slot,
        `(umask 077 && printf '%s\\n' ${String(holder.pid)} > ${quotePosixShell(pidFile)})`
      )
      const next = adoptedRecord(current, holder.version, now())
      if (next !== current) {
        await writeNephdevdActivationRecord(slot, next)
      }
      return {
        outcome: 'adopted' as const,
        version: holder.version,
        pid: holder.pid,
        record: next
      }
    },
    () => {
      throw new WslNephdevdUnrecordedInstanceError(
        'Another NephDev is changing this distro’s server, so an unrecorded nephdevd cannot be adopted now.'
      )
    }
  )
}
