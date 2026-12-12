/** Release conversion setups stranded before staging by refused SSH forwarding. Stop any activated slot, unregister, then use undeployed-fence release; source rows remain intact for retry. */
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { removeManagedNephdevdEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-nephdevd-store'
import { findNephdevdMigrationSourceCutoverForTarget } from '../../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-cutover-journal'
import { releaseUndeployedMigrationFence } from '../../../ssh/migration-source/nephdevd-migration-source-fence'
import { closeNephdevdManagedTunnel } from '../../lifecycle/nephdevd-managed-tunnel'
import type { SshTargetNephdevdClaims } from '../../../ssh/targets/ssh-target-nephdevd-claims'
import { withNephdevdActivationLock } from '../../activation/nephdevd-activation-lock'
import { withDeactivatedVersionCommitted } from '../../activation/nephdevd-activation-record'
import {
  readNephdevdActivationRecord,
  writeNephdevdActivationRecord
} from '../../activation/nephdevd-activation-record-store'
import { managedNephdevdSlot } from '../../lifecycle/nephdevd-managed-runtime-context'
import { resolveNephdevdRemoteContext } from '../../install/nephdevd-remote-context'
import { nephdevdStopFreedTheHost } from '../../install/nephdevd-remote-process-control'
import { nephdevdSlotDir, stopNephdevdSlot } from '../../activation/nephdevd-recovery-slot'

import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../../ssh/targets/ssh-target-registry'
import { errorMessage } from '../../../../shared/errors/error-message'

export async function releaseUnreachableNephdevdSetup(args: {
  userDataPath: string
  claims: SshTargetNephdevdClaims
  targetId: string
  signal?: AbortSignal
}): Promise<void> {
  const cutover = findNephdevdMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  // Staged/committed destinations require their own evidence before release.
  if (cutover?.phase !== 'source-fenced') {
    return
  }
  const environmentId = cutover.destinationEnvironmentId
  await closeNephdevdManagedTunnel(environmentId).catch(() => undefined)
  await stopStrandedNephdevd(args.targetId, args.signal).catch((error: unknown) => {
    console.warn(`[nephdevd] Could not stop the unreachable setup's server: ${errorMessage(error)}`)
  })
  const isRegistered = async (id: string): Promise<boolean> =>
    (await listEnvironments(args.userDataPath)).some((entry) => entry.id === id)
  // Unregister first so an interrupted release leaves a recoverable undeployed fence.
  if (await isRegistered(environmentId)) {
    await removeManagedNephdevdEnvironment(args.userDataPath, environmentId)
  }
  await releaseUndeployedMigrationFence({
    userDataPath: args.userDataPath,
    claims: args.claims,
    targetId: args.targetId,
    isDestinationRegistered: isRegistered,
    signal: args.signal
  })
}

/** Clear active only after proven slot exit; daemon terminals may outlive it. */
async function stopStrandedNephdevd(targetId: string, signal?: AbortSignal): Promise<void> {
  const target = getSshTargetRegistryStore()?.getTarget(targetId)
  const connectionManager = getSshConnectionManager()
  if (!target || !connectionManager) {
    return
  }
  const context = await resolveNephdevdRemoteContext(
    target,
    await connectionManager.connect(target),
    signal
  )
  if (!context.activationRecord.active) {
    return
  }
  // Port is irrelevant because this recovery never launches a slot.
  const slot = managedNephdevdSlot(context, 0, signal)
  await withNephdevdActivationLock(
    slot,
    async () => {
      const record = await readNephdevdActivationRecord(slot)
      if (!record.active) {
        return
      }
      const stopped = await stopNephdevdSlot(slot, nephdevdSlotDir(slot, record.active), false)
      if (nephdevdStopFreedTheHost(stopped)) {
        await writeNephdevdActivationRecord(slot, withDeactivatedVersionCommitted(record))
      }
    },
    () => undefined
  )
}
