/** Pair with an already-running foreign build before considering update; an unpaired first deploy cannot census its terminals. */
import type { ServeReadiness } from '../../server/serve-readiness'
import type { NephdevdManagedDeferral } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { nephdevdActivationFenceRefusal } from './nephdevd-activation-fence-hold'
import { NephdevdActiveReadinessError, probeActiveNephdevdReadiness } from './nephdevd-active-readiness'
import type { NephdevdActivationRecord } from './nephdevd-activation-record'
import { readNephdevdActivationRecord } from './nephdevd-activation-record-store'
import { wakeStoppedManagedNephdevd } from '../lifecycle/nephdevd-managed-wake'
import { resolveNephdevdSlotIdentity, type NephdevdSlotOptions } from './nephdevd-recovery-slot'

export type NephdevdRunningAdoption = {
  version: string
  readiness: ServeReadiness
  /** Reads the adopted slot's readiness again, e.g. after it rebinds its port. */
  reprobe: () => Promise<ServeReadiness>
}

/** No foreign activation returns null for normal deploy. A held peer fence defers: deploying without pairing would only fail census (#28833). */
export async function adoptRunningNephdevdVersion(
  slot: NephdevdSlotOptions,
  record: NephdevdActivationRecord,
  localVersion: string,
  retryClearedFence = true
): Promise<NephdevdRunningAdoption | NephdevdManagedDeferral | null> {
  if (!record.active || record.active === localVersion) {
    return null
  }
  // Wake only on proven server exit; idle stops leave daemon terminals alive.
  const wake = await wakeStoppedManagedNephdevd(slot)
  switch (wake.outcome) {
    // Another desktop stopped it meanwhile; the deploy's own gates decide.
    case 'not-activated':
      return null
    case 'fenced': {
      // E.g. another desktop starting it after a reboot; a later connect pairs with it.
      const { cleared, ...refusal } = await nephdevdActivationFenceRefusal(slot, 'server start')
      if (cleared && retryClearedFence) {
        return adoptRunningNephdevdVersion(slot, record, localVersion, false)
      }
      return { outcome: 'deferred', candidateVersion: localVersion, ...refusal, forceable: false }
    }
    case 'unverifiable':
      throw new NephdevdActiveReadinessError(
        'unverifiable',
        `NephDev ${record.active} runs this host's server, but its process state is unverifiable, ` +
          'so it was left as it is. Try connecting again.'
      )
    case 'recovery-refused':
      throw new Error(wake.reason)
    case 'serving':
    case 'started':
      break
  }
  // Re-read activation because wake follows peer changes to the current record.
  const active = (await readNephdevdActivationRecord(slot)).active
  if (!active || active === localVersion) {
    return null
  }
  const identity = await resolveNephdevdSlotIdentity(slot, active)
  const reprobe = () =>
    probeActiveNephdevdReadiness(
      { ...slot, remoteInstallDir: identity.remoteDir },
      { buildHash: identity.buildHash, fullVersion: identity.version }
    )
  return { version: active, readiness: await reprobe(), reprobe }
}
