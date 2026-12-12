// Plain-Node runtime entrypoint loaded by `nephdev serve --supervise` update helpers after electron-vite replaces out/main.
export { evaluateNephdevdActivation } from './activation/nephdevd-activation-gate'
export {
  resolveNephdevdActivationReadinessTimeout,
  withNephdevdActivationLock
} from './activation/nephdevd-activation-lock'
export { withActivatedVersion } from './activation/nephdevd-activation-record'
export { captureNephdevdActivationSnapshot } from './activation/nephdevd-activation-snapshot-capture'
export {
  readNephdevdCandidateProcess,
  nephdevdCandidateWasLastOwner,
  stopRecordedNephdevdCandidate
} from './activation/nephdevd-foreground-candidate-process'
export { putTransactionIncumbentBack } from './activation/nephdevd-transaction-incumbent'
export {
  readNephdevdActivationRecord,
  readNephdevdActivationRecordStrict,
  writeNephdevdActivationRecord
} from './activation/nephdevd-activation-record-store'
export { recoverInterruptedNephdevdActivation } from './activation/nephdevd-activation-recovery'
export { writeNephdevdActivationTransaction } from './activation/nephdevd-activation-transaction-store'
export {
  createNephdevdActivationTransaction,
  withNephdevdActivationCandidateProcess,
  withNephdevdActivationCandidateReady,
  withNephdevdActivationIncumbentStopped,
  withNephdevdActivationSnapshot
} from './activation/nephdevd-activation-transaction-transitions'
export {
  initNephdevdHeldFenceTokenFile,
  NEPHDEVD_HELD_FENCE_TOKENS_FILE_NAME
} from './activation/nephdevd-held-fence-tokens'
export { nephdevdSnapshotPath, recoverNephdevdIncumbent } from './activation/nephdevd-incumbent-recovery'
export { NEPHDEVD_SHUTDOWN_DEADLINE_MS } from '../nephdevd/host-lifecycle/managed-stop/nephdevd-stop-deadlines'
export { resolveNephdevdSlotIdentity } from './activation/nephdevd-recovery-slot'
export { rollBackUnchangedNephdevdActivation } from './activation/nephdevd-unchanged-state-rollback'
export { nephdevdSnapshotsRoot } from './host-state/nephdevd-snapshot-room'
export { execNephdevdStateMutationOr } from './host-state/nephdevd-state-mutation-exec'
export {
  captureNephdevdStateSnapshotCommand,
  nephdevdSnapshotDirName,
  parseNephdevdSnapshotCapture
} from './host-state/nephdevd-state-snapshot'
export { nephdevdSnapshotFailureReason } from './host-state/nephdevd-state-snapshot-space'
export { createLocalNephdevdHostTransport } from './install/nephdevd-local-host-transport'
export { readRemoteNephdevdBuildHash } from './install/nephdevd-remote-build-hash'
export { gcOldNephdevdVersions } from './install/nephdevd-remote-gc'
export { nephdevdRemoteBaseDir } from './install/nephdevd-remote-windows-node'
export { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
export { NEPHDEVD_INSTALL_MODEL, remoteInstallVersionDirRegex } from './install/remote-install-model'
export { gcRemoteNodeRuntimeStore } from './install/remote-node-runtime-store-gc'
export {
  computeRemoteInstallDir,
  isRemoteInstallComplete
} from './install/remote-versioned-install'
export { getRemoteHostPlatform } from '../ssh/remote-host/ssh-remote-platform'
