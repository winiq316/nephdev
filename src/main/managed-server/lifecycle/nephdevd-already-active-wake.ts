import { NephdevdCrashLoopError, wakeManagedNephdevdUnlessCrashLooping } from './nephdevd-managed-crash-loop'
import { wakeStoppedManagedNephdevd } from './nephdevd-managed-wake'
import type { NephdevdSlotOptions } from '../activation/nephdevd-recovery-slot'

/** Already-active deploys launch nothing; wake that slot only on proven exit, including after reboot. Return whether it was started. */
export async function wakeAlreadyActiveNephdevd(
  options: NephdevdSlotOptions,
  /** SSH-managed hosts share the crash-loop brake with every other automatic wake. */
  managed?: { environmentId: string; hostLabel: string }
): Promise<boolean> {
  const wake = managed
    ? await wakeManagedNephdevdUnlessCrashLooping(managed.environmentId, managed.hostLabel, options)
    : await wakeStoppedManagedNephdevd(options)
  if (wake.outcome === 'crash-loop') {
    throw new NephdevdCrashLoopError(wake.detail)
  }
  if (wake.outcome === 'recovery-refused') {
    throw new Error(wake.reason)
  }
  return wake.outcome === 'started'
}
