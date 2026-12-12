/** A slot this connect uploaded whose candidate then failed its start check is deleted, so the next connect re-uploads it instead of relaunching the same broken bytes. */
import { readNephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-record-store'
import { nephdevdGcPinnedDirNames } from '../../managed-server/activation/nephdevd-activation-record'
import {
  probeNephdevdSlotReadiness,
  provenLiveDaemonVersion
} from '../../managed-server/lifecycle/nephdevd-managed-version-gc'
import { withNephdevdActivationLock } from '../../managed-server/activation/nephdevd-activation-lock'
import { removeRemoteInstallVersionDir } from '../../managed-server/install/remote-install-gc'
import {
  NEPHDEVD_INSTALL_MODEL,
  remoteInstallDirName
} from '../../managed-server/install/remote-install-model'
import { readNephdevdGcTransactionPins } from '../../managed-server/activation/nephdevd-gc-transaction-pins'
import {
  nephdevdSlotDir,
  type NephdevdSlotOptions
} from '../../managed-server/activation/nephdevd-recovery-slot'
import type { NephdevdDeployResult } from '../../managed-server/install/nephdevd-remote-deploy'
import { isWslNephdevdSlotInUse } from './wsl-nephdevd-slot-process-probe'

export async function removeFailedFreshWslNephdevdInstall(
  slot: NephdevdSlotOptions,
  deployed: NephdevdDeployResult
): Promise<void> {
  if (
    deployed.outcome !== 'installed-not-activated' ||
    !deployed.startCheckFailed ||
    !deployed.freshlyInstalled
  ) {
    return
  }
  const version = deployed.fullVersion
  try {
    // Under the activation fence, so no activator can preflight or launch this slot meanwhile.
    const outcome = await withNephdevdActivationLock(
      slot,
      async () => {
        if (!(await mayRemove(slot, version))) {
          return 'pinned'
        }
        const removed = await removeRemoteInstallVersionDir(
          slot.conn,
          NEPHDEVD_INSTALL_MODEL,
          nephdevdSlotDir(slot, version),
          slot.host,
          { isDirLive: (dir) => isWslNephdevdSlotInUse(slot, dir) }
        )
        return removed ? 'removed' : 'in-use'
      },
      () => 'fenced'
    )
    console.warn(
      outcome === 'removed'
        ? `[wsl-nephdevd] Removed nephdevd ${version}, which failed its start check after install.`
        : `[wsl-nephdevd] Kept failed nephdevd ${version} (${outcome}): it may still be in use.`
    )
  } catch (error) {
    // The connect already failed; a cleanup error must not replace its reason.
    console.warn(`[wsl-nephdevd] Could not remove failed nephdevd ${version}:`, error)
  }
}

/** The GC's pins: active, rollback target, the active daemon's build and any journaled slot. */
async function mayRemove(slot: NephdevdSlotOptions, version: string): Promise<boolean> {
  const dirName = remoteInstallDirName(NEPHDEVD_INSTALL_MODEL, version)
  const record = await readNephdevdActivationRecord(slot)
  // Nothing active serves terminals; a daemon the rejected candidate left here is caught by the process probe.
  const liveDaemonVersion = record.active
    ? provenLiveDaemonVersion(await probeNephdevdSlotReadiness(slot, record.active))
    : null
  if (liveDaemonVersion === undefined) {
    return false
  }
  if (nephdevdGcPinnedDirNames(record, liveDaemonVersion).includes(dirName)) {
    return false
  }
  const transaction = await readNephdevdGcTransactionPins(slot, { callerHoldsFence: true })
  return transaction.state === 'pinned' && !transaction.dirNames.includes(dirName)
}
