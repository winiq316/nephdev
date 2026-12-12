import type { AutomationService } from '../../automations/automation-service'
import type { Store } from '../../persistence/loading-store/store'
import type { NephdevRuntimeService } from '../../runtime/nephdev-runtime'
import { startWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-startup'
import { getWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-registry'
import { nephdevdAutomationsKeepHostBusy, startNephdevdAutomations } from './nephdevd-automations'
import type { NephdevdUsageClients } from './nephdevd-usage-service'

/** The host's own background jobs: automation schedules and workspace cleanup rules. */
export function startNephdevdSchedulers(
  runtime: NephdevRuntimeService,
  store: Store,
  usage: NephdevdUsageClients,
  registerCleanup: (cleanup: () => void) => void
): { automations: AutomationService } {
  const automations = startNephdevdAutomations(runtime, store, usage, registerCleanup)
  const cleanupRunner = startWorkspaceCleanupRunner(runtime, store)
  registerCleanup(() => cleanupRunner?.stop())
  return { automations }
}

/** A cleanup run mid-removal must finish before idle exit, like a pending automation run. */
export function nephdevdSchedulersKeepHostBusy(runtime: NephdevRuntimeService, store: Store): boolean {
  return (
    nephdevdAutomationsKeepHostBusy(store) || getWorkspaceCleanupRunner(runtime)?.isRunning() === true
  )
}
