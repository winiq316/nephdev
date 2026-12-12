import process from 'node:process'
import { profileStateAccessMachineIdentity } from '../../persistence/profile-state/access/profile-state-access-identity'
import { readNephdevdProcessIncarnation } from './nephdevd-process-start-time'
import { NephdevdInstanceLockError } from './nephdevd-data-root-privacy'
import { nephdevdCloneMachineHint, nephdevdPeerIsLiveCloneMachine } from './nephdevd-lock-clone-machine'
import {
  nephdevdStaleLockReclaimCommand,
  type NephdevdReclaimHintRuntime
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stale-lock-reclaim'

/** Match machine identity, then legacy boot identity; identity-less records require local-only storage. */
export function nephdevdLockHolderLocality(
  holder: NephdevdPeerMachine,
  self: NephdevdPeerMachine,
  dataRootIsOnLocalDisk: () => boolean,
  platform: NodeJS.Platform = process.platform
): 'local' | 'foreign' | 'unknown' {
  if (holder.machineIdentity && self.machineIdentity) {
    if (holder.machineIdentity !== self.machineIdentity) {
      return 'foreign'
    }
    return nephdevdPeerIsLiveCloneMachine(holder, self, dataRootIsOnLocalDisk, platform)
      ? 'unknown'
      : 'local'
  }
  if (holder.bootId && holder.bootId === self.bootId) {
    return 'local'
  }
  return dataRootIsOnLocalDisk() ? 'local' : 'unknown'
}

export type NephdevdPeerMachine = {
  machineIdentity?: string
  bootId?: string
  /** Latest of the record's own timestamp and its heartbeat mtime. */
  writtenAtMs?: number
  bootStartedAtMs?: number
  nowMs?: number
}

export function currentNephdevdPeerMachine(): NephdevdPeerMachine {
  const machineIdentity = profileStateAccessMachineIdentity()
  const bootId = readNephdevdProcessIncarnation(process.pid)?.bootId
  return { ...(machineIdentity ? { machineIdentity } : {}), ...(bootId ? { bootId } : {}) }
}

/** PIDs require a provable machine and boot match; unknown peers are never assumed exited. */
export function nephdevdPeerPidIsJudgeableHere(
  peer: NephdevdPeerMachine,
  self: NephdevdPeerMachine,
  dataRootIsOnLocalDisk: () => boolean
): boolean {
  if (peer.bootId && self.bootId && peer.bootId !== self.bootId) {
    return false
  }
  return nephdevdLockHolderLocality(peer, self, dataRootIsOnLocalDisk) === 'local'
}

export function nephdevdLockHolderUnverifiableError(lock: {
  holder: string
  foreign: boolean
  /** The holder runs on another machine that reports this machine-id. */
  cloneMachine?: { role: 'nephdevd' | 'desktop' }
  dataRoot: string
  lockPath: string
  /** Managed hosts may lack launchers on PATH, so name this runtime/entry in reclaim hints. */
  hintRuntime: NephdevdReclaimHintRuntime | null
}): NephdevdInstanceLockError {
  const command = nephdevdStaleLockReclaimCommand(lock.dataRoot, lock.hintRuntime)
  const reclaim =
    process.platform === 'linux'
      ? `run \`${command}\` on the machine it ran on to check and clear it, or `
      : ''
  const cloneHint = lock.cloneMachine ? ` ${nephdevdCloneMachineHint(lock.cloneMachine.role)}` : ''
  return new NephdevdInstanceLockError(
    'nephdevd_instance_lock_holder_unverifiable',
    `${lock.holder} holds the data root ${lock.dataRoot}${lock.foreign || lock.cloneMachine ? ' from another machine' : ''}. ` +
      'NephDev cannot check from here whether it is still running, because this data root may be ' +
      `shared with other machines. Stop it there. If it is not running anywhere, ${reclaim}` +
      `delete ${lock.lockPath} once you are sure.${cloneHint}`
  )
}
