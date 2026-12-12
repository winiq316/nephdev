/** Retry live fences later, clear abandoned bare fences, and require recovery for interrupted journaled state. */
import {
  nephdevdActivationFenceExists,
  withStaleNephdevdActivationRecoveryLock,
  type NephdevdActivationLockOptions
} from './nephdevd-activation-lock'
import { readNephdevdActivationTransaction } from './nephdevd-activation-transaction-store'
import { nephdevdActivationFenceLockDir } from './nephdevd-activation-transaction'
import { isRelayInstallLockStale } from '../install/remote-install-lock'
import { findExitedOwnLockToken } from './nephdevd-exited-own-lock'
import { nephdevdRemoteBaseDir } from '../install/nephdevd-remote-windows-node'

export const NEPHDEVD_ACTIVATION_FENCE_BUSY_CODE = 'nephdevd_activation_fence_busy'
const NEPHDEVD_ACTIVATION_RECOVERY_REQUIRED_CODE = 'nephdevd_activation_recovery_required'

type NephdevdActivationFenceRefusal = {
  code: string
  reason: string
  /** Bare stale fence cleared; the caller may retry immediately. */
  cleared?: true
}

export async function nephdevdActivationFenceRefusal(
  options: NephdevdActivationLockOptions,
  attempt: string
): Promise<NephdevdActivationFenceRefusal> {
  const lockDir = nephdevdActivationFenceLockDir(options.host, options.remoteHome)
  const journal = (await readNephdevdActivationTransaction(options).catch(() => null)) !== null
  const baseDir = nephdevdRemoteBaseDir(options.host, options.remoteHome)
  const stale =
    (await findExitedOwnLockToken(options, lockDir, { baseDir, guardsStateMutation: true })) !==
      null || (await isRelayInstallLockStale(options.conn, lockDir, options.host))
  if (stale && !journal && (await clearAbandonedFence(options))) {
    return {
      code: NEPHDEVD_ACTIVATION_FENCE_BUSY_CODE,
      reason: `An abandoned fence held this host and was cleared; the ${attempt} is retried.`,
      cleared: true
    }
  }
  const stuck = stale || (journal && !(await nephdevdActivationFenceExists(options).catch(() => true)))
  return stuck
    ? {
        code: NEPHDEVD_ACTIVATION_RECOVERY_REQUIRED_CODE,
        reason: `An interrupted update or stop holds this host, so the ${attempt} did not start. Recover it first.`
      }
    : {
        code: NEPHDEVD_ACTIVATION_FENCE_BUSY_CODE,
        reason: `Another run is changing this host’s NephDev server, so the ${attempt} did not start. It is retried on a later connect.`
      }
}

/** Drop a stale fence only after rechecking under takeover that no journal appeared. */
async function clearAbandonedFence(options: NephdevdActivationLockOptions): Promise<boolean> {
  try {
    return await withStaleNephdevdActivationRecoveryLock(options, async (lock) => {
      if (await readNephdevdActivationTransaction(options)) {
        lock.retain()
        return false
      }
      return true
    })
  } catch {
    // Failed takeover leaves the fence intact for normal refusal classification.
    return false
  }
}
