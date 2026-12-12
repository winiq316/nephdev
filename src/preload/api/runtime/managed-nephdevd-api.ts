/** Managed nephdevd servers over SSH; desktop-only, so web clients leave it undefined. */
import { ipcRenderer } from 'electron'
import type {
  NephdevdDeltaMovePreview,
  NephdevdDeltaMoveResult,
  NephdevdManagedCancelStopResult,
  NephdevdManagedConversionResult,
  NephdevdManagedDeployResult,
  NephdevdManagedForgetResult,
  NephdevdManagedPastLiveTerminals,
  NephdevdManagedPendingMigrationRow,
  NephdevdManagedRecoveryResult,
  NephdevdManagedRestartResult,
  NephdevdManagedStaleLockReclaimRequest,
  NephdevdManagedStaleLockReclaimResult,
  NephdevdManagedRollbackResult,
  NephdevdManagedRuntimeStatus,
  NephdevdManagedStopResult
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import type { PublicKnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  RuntimeSshAccessLinkRequest,
  RuntimeSshAccessUnlinkRequest
} from '../../../shared/remote-runtime/host-catalog/runtime-ssh-access'

export type ManagedNephdevdPreloadApi = {
  deploy: (args: {
    name: string
    sshTargetId: string
    force?: boolean
  }) => Promise<NephdevdManagedDeployResult>
  getStatus: (args: { selector: string }) => Promise<NephdevdManagedRuntimeStatus>
  update: (args: {
    selector: string
    force?: boolean
    pastLiveTerminals?: NephdevdManagedPastLiveTerminals
  }) => Promise<NephdevdManagedDeployResult>
  rollback: (args: { selector: string }) => Promise<NephdevdManagedRollbackResult>
  recover: (args: {
    selector: string
    /** Restore the snapshot over state a rejected build changed; see NEPHDEVD_RECOVERY_CHANGED_STATE_CODE. */
    acceptChangedState?: boolean
  }) => Promise<NephdevdManagedRecoveryResult>
  /** Restarts from this client's SSH session; refused while terminals run. */
  restart: (args: { selector: string }) => Promise<NephdevdManagedRestartResult>
  /** Without `yes`, only reports whether the host's instance lock may be cleared. */
  reclaimStaleLock: (
    args: { selector: string } & NephdevdManagedStaleLockReclaimRequest
  ) => Promise<NephdevdManagedStaleLockReclaimResult>
  stop: (args: { selector: string }) => Promise<NephdevdManagedStopResult>
  cancelStop: (args: { selector: string }) => Promise<NephdevdManagedCancelStopResult>
  forget: (args: { selector: string }) => Promise<NephdevdManagedForgetResult>
  linkSshAccess: (args: RuntimeSshAccessLinkRequest) => Promise<PublicKnownRuntimeEnvironment>
  unlinkSshAccess: (args: RuntimeSshAccessUnlinkRequest) => Promise<PublicKnownRuntimeEnvironment>
  convertSshHost: (args: {
    sshTargetId: string
    name: string
  }) => Promise<NephdevdManagedConversionResult>
  listPendingMigrations: () => Promise<NephdevdManagedPendingMigrationRow[]>
  previewDeltaMove: (args: { sshTargetId: string }) => Promise<NephdevdDeltaMovePreview>
  moveDelta: (args: { sshTargetId: string }) => Promise<NephdevdDeltaMoveResult>
  keepServerVersion: (args: { sshTargetId: string }) => Promise<void>
  /** "Move anyway": the next connect leaves what can't move on this desktop. */
  allowMoveLeavingBehind: (args: { sshTargetId: string }) => Promise<void>
}

export const managedNephdevdApi: ManagedNephdevdPreloadApi = {
  deploy: (args) => ipcRenderer.invoke('runtimeEnvironments:deployNephdevd', args),
  getStatus: (args) => ipcRenderer.invoke('runtimeEnvironments:getNephdevdStatus', args),
  update: (args) => ipcRenderer.invoke('runtimeEnvironments:updateNephdevd', args),
  rollback: (args) => ipcRenderer.invoke('runtimeEnvironments:rollbackNephdevd', args),
  recover: (args) => ipcRenderer.invoke('runtimeEnvironments:recoverNephdevd', args),
  restart: (args) => ipcRenderer.invoke('runtimeEnvironments:restartNephdevd', args),
  reclaimStaleLock: (args) => ipcRenderer.invoke('runtimeEnvironments:reclaimNephdevdStaleLock', args),
  stop: (args) => ipcRenderer.invoke('runtimeEnvironments:stopNephdevd', args),
  cancelStop: (args) => ipcRenderer.invoke('runtimeEnvironments:cancelNephdevdStop', args),
  forget: (args) => ipcRenderer.invoke('runtimeEnvironments:forgetNephdevd', args),
  linkSshAccess: (args) => ipcRenderer.invoke('runtimeEnvironments:linkSshAccess', args),
  unlinkSshAccess: (args) => ipcRenderer.invoke('runtimeEnvironments:unlinkSshAccess', args),
  convertSshHost: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:convertSshHostToManagedNephdevd', args),
  listPendingMigrations: () => ipcRenderer.invoke('runtimeEnvironments:listPendingNephdevdMigrations'),
  previewDeltaMove: (args) => ipcRenderer.invoke('runtimeEnvironments:previewNephdevdDeltaMove', args),
  moveDelta: (args) => ipcRenderer.invoke('runtimeEnvironments:moveNephdevdDelta', args),
  keepServerVersion: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:keepNephdevdServerVersion', args),
  allowMoveLeavingBehind: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:allowNephdevdMoveLeavingBehind', args)
}
