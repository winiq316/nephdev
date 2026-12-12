// Only refusals sealed by the pinned key may trigger repair; foreign servers fail identity checks.
import type { KnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { pairingRevisionOf, type ManagedNephdevdPairingGate } from './nephdevd-managed-pairing-repair'
import {
  NephdevdManagedIdentityError,
  NephdevdManagedPairingRejectedError
} from './nephdevd-managed-tunnel-identity'

export type ManagedNephdevdPairingRecovery = {
  resolve: (environmentId: string) => KnownRuntimeEnvironment | Promise<KnownRuntimeEnvironment>
  repairs: ManagedNephdevdPairingGate
  ensure: (environment: KnownRuntimeEnvironment) => Promise<void>
}

/** Check cached refusal before building; permit one repair and rebuild on a refused pairing. */
export async function buildWithPairingRepair(
  recovery: ManagedNephdevdPairingRecovery,
  environmentId: string,
  build: (environment: KnownRuntimeEnvironment) => Promise<void>
): Promise<'built' | 'repaired'> {
  const refused = await recovery.resolve(environmentId)
  const epoch = recovery.repairs.resetEpoch(environmentId)
  const standing = recovery.repairs.standingFailure(environmentId, pairingRevisionOf(refused))
  if (standing) {
    throw standing
  }
  try {
    await build(refused)
    return 'built'
  } catch (error) {
    if (error instanceof NephdevdManagedIdentityError && error.kind === 'replaced-server') {
      throw recovery.repairs.recordStandingRefusal(
        environmentId,
        pairingRevisionOf(refused),
        epoch,
        error
      )
    }
    if (!(error instanceof NephdevdManagedPairingRejectedError)) {
      throw error
    }
    console.warn('[managed-nephdevd] The NephDev server refused this desktop; pairing again:', error)
  }
  // Revision matching joins already-completed repairs instead of repeating host work.
  const repaired = await recovery.repairs.repair(environmentId, pairingRevisionOf(refused))
  try {
    await recovery.ensure(repaired)
  } catch (error) {
    throw error instanceof NephdevdManagedPairingRejectedError
      ? recovery.repairs.recordRefusedAfterRepair(environmentId, pairingRevisionOf(repaired), epoch)
      : error
  }
  return 'repaired'
}
