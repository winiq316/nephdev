/** Check snapshot room before stopping a serving incumbent (#30491). */
import { nephdevdRemoteBaseDir } from '../install/nephdevd-remote-windows-node'
import { execNephdevdRemoteOr } from '../install/nephdevd-remote-runtime-control'
import {
  NEPHDEVD_STATE_SNAPSHOT_DIR,
  type NephdevdActivationRecord
} from '../activation/nephdevd-activation-record'
import {
  nephdevdSnapshotShortfallKb,
  nephdevdSnapshotShortfallMessage,
  nephdevdSnapshotSpaceCommand,
  parseNephdevdSnapshotSpace
} from './nephdevd-state-snapshot-space'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import type { NephdevdSlotOptions } from '../activation/nephdevd-recovery-slot'

export const NEPHDEVD_SNAPSHOT_SPACE_INSUFFICIENT_CODE = 'nephdevd_snapshot_space_insufficient'

export function nephdevdSnapshotsRoot(options: Pick<NephdevdSlotOptions, 'host' | 'remoteHome'>): string {
  return joinRemotePath(
    options.host,
    nephdevdRemoteBaseDir(options.host, options.remoteHome),
    NEPHDEVD_STATE_SNAPSHOT_DIR
  )
}

/** Unknown room proceeds to authoritative capture; return a refusal only for proven insufficient space. */
export async function nephdevdSnapshotRoomRefusal(
  options: NephdevdSlotOptions,
  record: NephdevdActivationRecord,
  fullVersion: string
): Promise<string | null> {
  const baseDir = nephdevdRemoteBaseDir(options.host, options.remoteHome)
  const command = nephdevdSnapshotSpaceCommand(
    options.host,
    options.userDataDir,
    nephdevdSnapshotsRoot(options),
    baseDir,
    record.snapshot ? [record.snapshot.dirName] : []
  )
  if (!command) {
    return null
  }
  const space = parseNephdevdSnapshotSpace(await measureRoom(options, command))
  const shortfall = nephdevdSnapshotShortfallKb(space)
  return space && shortfall !== null
    ? nephdevdSnapshotShortfallMessage(space, shortfall, {
        userDataDir: options.userDataDir,
        baseDir,
        fullVersion,
        active: record.active
      })
    : null
}

async function measureRoom(options: NephdevdSlotOptions, command: string): Promise<string> {
  try {
    return await execNephdevdRemoteOr(options, command)
  } catch (error) {
    // Unconfirmed read-only cleanup leaves room unknown; capture decides, unless caller cancelled.
    if (isUnconfirmedSshCommandTermination(error) && !options.signal?.aborted) {
      return ''
    }
    throw error
  }
}
