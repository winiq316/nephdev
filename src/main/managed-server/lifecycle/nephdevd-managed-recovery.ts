import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { NephdevdManagedRecoveryResult } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { recoverInterruptedNephdevdActivation } from '../activation/nephdevd-activation-recovery'
import { managedNephdevdSlot, resolveLinkedNephdevdContext } from './nephdevd-managed-runtime-context'

import { refreshMaintainedNephdevdPairing } from './nephdevd-maintenance-pairing-refresh'
import type { LifecycleArgs } from './nephdevd-managed-lifecycle'
import { withManagedNephdevdLifecycle, followLaunchedServerPort } from './nephdevd-managed-lifecycle'

export async function recoverManagedNephdevdEnvironment(
  userDataPath: string,
  args: LifecycleArgs & { acceptChangedState?: boolean }
): Promise<NephdevdManagedRecoveryResult> {
  return await withManagedNephdevdLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedNephdevdContext(environment, deployment, args.signal)
      const result = await recoverInterruptedNephdevdActivation({
        ...managedNephdevdSlot(context, deployment.remotePort, args.signal),
        acceptChangedState: args.acceptChangedState === true
      })
      if (result.outcome !== 'recovered') {
        return result
      }
      const updated = result.readiness
        ? await refreshMaintainedNephdevdPairing(userDataPath, environment.id, result.readiness)
        : environment
      if (result.activeVersion) {
        await followLaunchedServerPort(userDataPath, environment.id)
      }
      return {
        outcome: 'recovered',
        resolution: result.resolution,
        activeVersion: result.activeVersion,
        environment: redactRuntimeEnvironment(updated)
      }
    }
  )
}
