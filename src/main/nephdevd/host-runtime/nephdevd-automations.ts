import type { Store } from '../../persistence/loading-store/store'
import type { NephdevRuntimeService } from '../../runtime/nephdev-runtime'
import type { AutomationService } from '../../automations/automation-service'
import { createRuntimeAutomationService } from '../../automations/runtime-automation-service'
import type { NephdevdUsageClients } from './nephdevd-usage-service'
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'

type AutomationStore = Pick<Store, 'listAutomations' | 'listAutomationRuns'>

let stopScheduler: (() => void) | null = null

export function startNephdevdAutomations(
  runtime: NephdevRuntimeService,
  store: Store,
  usage: NephdevdUsageClients,
  registerCleanup: (cleanup: () => void) => void
): AutomationService {
  const service = createRuntimeAutomationService({
    store,
    runtime,
    ...usage,
    allowRemoteHostScheduling: true
  })
  stopScheduler = () => service.stop()
  // Stop before final profile flush so runs cannot persist afterward.
  registerCleanup(() => service.stop())
  service.start()
  return service
}

export function stopNephdevdAutomationScheduler(): void {
  stopScheduler?.()
}

/** Pending schedules/runs must keep the host alive. */
export function nephdevdAutomationsKeepHostBusy(store: AutomationStore): boolean {
  return (
    store.listAutomations().some((automation) => automation.enabled) ||
    store.listAutomationRuns().some((run) => !isFinalAutomationRunStatus(run.status))
  )
}
