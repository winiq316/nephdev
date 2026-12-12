import {
  NEPHDEV_APP_RESTART_ABORTED_EVENT,
  NEPHDEV_APP_RESTART_STARTED_EVENT,
  NEPHDEV_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT,
  NEPHDEV_UPDATER_QUIT_AND_INSTALL_STARTED_EVENT
} from '../../../../shared/updater/updater-renderer-events'
import { NEPHDEV_RENDERER_SHUTDOWN_CHECKPOINT_ABORTED_EVENT } from '../../../../shared/app-lifecycle/shutdown/renderer-shutdown-events'

let intentionalAppRestartInProgress = false

export function isIntentionalAppRestartInProgress(): boolean {
  return intentionalAppRestartInProgress
}

export function registerUpdaterBeforeUnloadBypass(): () => void {
  const markInProgress = (): void => {
    intentionalAppRestartInProgress = true
  }
  const clearInProgress = (): void => {
    intentionalAppRestartInProgress = false
  }

  window.addEventListener(NEPHDEV_UPDATER_QUIT_AND_INSTALL_STARTED_EVENT, markInProgress)
  window.addEventListener(NEPHDEV_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT, clearInProgress)
  window.addEventListener(NEPHDEV_APP_RESTART_STARTED_EVENT, markInProgress)
  window.addEventListener(NEPHDEV_APP_RESTART_ABORTED_EVENT, clearInProgress)
  window.addEventListener(NEPHDEV_RENDERER_SHUTDOWN_CHECKPOINT_ABORTED_EVENT, clearInProgress)

  return () => {
    window.removeEventListener(NEPHDEV_UPDATER_QUIT_AND_INSTALL_STARTED_EVENT, markInProgress)
    window.removeEventListener(NEPHDEV_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT, clearInProgress)
    window.removeEventListener(NEPHDEV_APP_RESTART_STARTED_EVENT, markInProgress)
    window.removeEventListener(NEPHDEV_APP_RESTART_ABORTED_EVENT, clearInProgress)
    window.removeEventListener(NEPHDEV_RENDERER_SHUTDOWN_CHECKPOINT_ABORTED_EVENT, clearInProgress)
    // HMR can re-register listeners; cleanup must reset the flag so failed restarts cannot suppress later unsaved-change prompts.
    intentionalAppRestartInProgress = false
  }
}
