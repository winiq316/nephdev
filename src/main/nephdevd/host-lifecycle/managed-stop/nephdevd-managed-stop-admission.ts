import type { NephdevdManagedStopRequest } from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import { persistNephdevdDaemonRetirementRecord } from './nephdevd-completed-stop-receipt'
import type { NephdevdDaemonRetirement } from '../../daemon/nephdevd-daemon-retirement'
import { stopNephdevdAutomationScheduler } from '../../host-runtime/nephdevd-automations'
import { holdNephdevdTerminalAdmissionUntilExit } from './nephdevd-stop-terminal-admission'
import { markHostShuttingDown } from '../../../startup/quit/host-shutdown-state'

// Keep daemon imports lazy so entry loading cannot initialize native code.
async function retireLazily(signal?: AbortSignal): Promise<NephdevdDaemonRetirement> {
  const { retireNephdevdDaemonIfIdle } = await import('../../daemon/nephdevd-daemon-retirement')
  return retireNephdevdDaemonIfIdle(signal ? { signal } : {})
}

/** Record managed-stop outcomes without vetoing the stop. */
export async function prepareNephdevdManagedStop(
  request: NephdevdManagedStopRequest,
  retire: (signal?: AbortSignal) => Promise<NephdevdDaemonRetirement> = retireLazily,
  stopAutomations: () => void = stopNephdevdAutomationScheduler,
  holdTerminalAdmission: () => void = holdNephdevdTerminalAdmissionUntilExit,
  signal?: AbortSignal
): Promise<void> {
  // Shutting down from here, before the drain, so nothing gated on it starts during retirement.
  markHostShuttingDown()
  // Fence spawns before potentially slow daemon retirement.
  holdTerminalAdmission()
  // Stop dispatch before census so new runs cannot race shutdown.
  stopAutomations()
  if (!request.retireIdleDaemon || signal?.aborted) {
    return
  }
  const outcome = await retire(signal).catch((error: unknown): NephdevdDaemonRetirement => ({
    retirement: 'unverifiable',
    liveSessions: null,
    reason: `Retirement failed: ${error instanceof Error ? error.message : String(error)}`
  }))
  // Late completion after the bounded prepare budget elapsed must not write stale receipts.
  if (signal?.aborted) {
    return
  }
  try {
    persistNephdevdDaemonRetirementRecord(request, outcome)
  } catch (error) {
    // Missing retirement records remain unverifiable to the completion reader.
    console.error('[nephdevd] could not record daemon retirement:', error)
  }
}
