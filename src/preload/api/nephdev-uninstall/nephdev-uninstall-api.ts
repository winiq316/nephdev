import type {
  NephdevUninstallFinishAction,
  NephdevUninstallPlan,
  NephdevUninstallRunStepArgs
} from '../../../shared/uninstall/nephdev-uninstall-types'

export type NephdevUninstallApi = {
  /** Read-only: what the cleanup would change on this machine. */
  getPlan: () => Promise<NephdevUninstallPlan>
  /** Runs one step and returns the whole plan with that step's entries updated. */
  runStep: (args: NephdevUninstallRunStepArgs) => Promise<NephdevUninstallPlan>
  finish: (action: NephdevUninstallFinishAction) => Promise<void>
}
