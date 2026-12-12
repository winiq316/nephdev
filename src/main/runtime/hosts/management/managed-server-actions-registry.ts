/** Desktop main publishes managed-server actions for runtime RPC; headless hosts without a registry advertise none. */
import type {
  NephdevdManagedPastLiveTerminals,
  NephdevdManagedCancelStopResult,
  NephdevdManagedDeployResult,
  NephdevdManagedForgetResult,
  NephdevdManagedRecoveryResult,
  NephdevdManagedRollbackResult,
  NephdevdManagedRuntimeStatus,
  NephdevdManagedStopResult
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'

export type ManagedServerActions = {
  /** `terminalCensus: false` reports terminals as uncounted instead of asking the server. */
  status: (
    selector: string,
    options?: { terminalCensus?: boolean }
  ) => Promise<NephdevdManagedRuntimeStatus>
  update: (
    selector: string,
    force: boolean,
    pastLiveTerminals?: NephdevdManagedPastLiveTerminals,
    /** With force, accepts that terminals nephdevd runs itself end when the census cannot count them. */
    endInProcessTerminals?: boolean
  ) => Promise<NephdevdManagedDeployResult>
  rollback: (selector: string) => Promise<NephdevdManagedRollbackResult>
  /** `acceptChangedState` restores the snapshot over state a rejected build changed. */
  recover: (selector: string, acceptChangedState?: boolean) => Promise<NephdevdManagedRecoveryResult>
  stop: (selector: string) => Promise<NephdevdManagedStopResult>
  cancelStop: (selector: string) => Promise<NephdevdManagedCancelStopResult>
  forget: (selector: string) => Promise<NephdevdManagedForgetResult>
  /** Forget only while another saved entry still manages the same server. */
  forgetRedundant: (selector: string) => Promise<NephdevdManagedForgetResult>
}

let registered: ManagedServerActions | null = null

export function registerManagedServerActions(actions: ManagedServerActions | null): void {
  registered = actions
}

export function getManagedServerActions(): ManagedServerActions | null {
  return registered
}
