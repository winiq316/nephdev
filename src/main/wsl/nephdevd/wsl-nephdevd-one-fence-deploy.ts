/**
 * A same-version WSL connect takes one activation fence instead of two: the deploy confirms the
 * slot is installed and skips its own fence, then the wake's fence re-reads the record and starts
 * the slot if it stopped. A fence the snapshot saw held, another version active by then, or a busy
 * fence all run the full deploy and wake, as before.
 */
import type { NephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-record'
import { wakeExpectedNephdevdUnderOneFence } from '../../managed-server/lifecycle/nephdevd-managed-wake'
import type {
  NephdevdDeployOptions,
  NephdevdDeployResult
} from '../../managed-server/install/nephdevd-remote-deploy'
import type { NephdevdSlotOptions } from '../../managed-server/activation/nephdevd-recovery-slot'

type DeployExtra = Pick<NephdevdDeployOptions, 'preRead' | 'sameVersionFencedByCaller'>

export async function deployWslNephdevdWithOneFence(
  slot: NephdevdSlotOptions,
  deploy: (extra: DeployExtra) => Promise<NephdevdDeployResult>,
  hinted: { preRead?: { record: NephdevdActivationRecord; fenceOpen: boolean } }
): Promise<{ deployed: NephdevdDeployResult; woken: boolean }> {
  if (!hinted.preRead?.fenceOpen) {
    return { deployed: await deploy(hinted), woken: false }
  }
  const first = await deploy({ ...hinted, sameVersionFencedByCaller: true })
  if (first.outcome !== 'already-active') {
    return { deployed: first, woken: false }
  }
  const wake = await wakeExpectedNephdevdUnderOneFence(slot, first.fullVersion)
  if (wake.outcome === 'replan' || wake.outcome === 'fenced') {
    // The host moved since the snapshot, so this deploy takes no hints.
    return { deployed: await deploy({}), woken: false }
  }
  if (wake.outcome === 'recovery-refused') {
    throw new Error(wake.reason)
  }
  return { deployed: first, woken: true }
}
