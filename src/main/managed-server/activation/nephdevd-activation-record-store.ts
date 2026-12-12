// Unreadable activation records must fail closed; treating them as absent could overwrite a live install and its rollback target.
import type { NephdevdHostTransport } from '../install/nephdevd-host-transport'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'
import {
  NEPHDEVD_ACTIVATION_FILENAME,
  emptyNephdevdActivationRecord,
  parseNephdevdActivationRecord,
  parseNephdevdActivationRecordStrict,
  serializeNephdevdActivationRecord,
  type NephdevdActivationReadResult,
  type NephdevdActivationRecord
} from './nephdevd-activation-record'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  readBoundedNephdevdRemoteRecord,
  writeAtomicNephdevdRemoteRecord
} from '../install/nephdevd-remote-record-file'

const NEPHDEVD_ACTIVATION_RECORD_MAX_BYTES = 64 * 1024

type ActivationRecordTarget = {
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  signal?: AbortSignal
}

export function nephdevdActivationPath(host: RemoteHostPlatform, remoteHome: string): string {
  return joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR, NEPHDEVD_ACTIVATION_FILENAME)
}

async function readActivationRecordState(
  options: ActivationRecordTarget
): Promise<NephdevdActivationReadResult> {
  const read = await readBoundedNephdevdRemoteRecord(
    options,
    nephdevdActivationPath(options.host, options.remoteHome),
    NEPHDEVD_ACTIVATION_RECORD_MAX_BYTES
  )
  return read.state === 'absent' ? read : parseNephdevdActivationRecord(read.raw)
}

export async function readNephdevdActivationRecord(
  options: ActivationRecordTarget
): Promise<NephdevdActivationRecord> {
  const parsed = await readActivationRecordState(options)
  if (parsed.state === 'ok') {
    return parsed.record
  }
  if (parsed.state === 'unreadable') {
    throw new Error(`Cannot read this host's nephdevd activation record: ${parsed.reason}`)
  }
  return emptyNephdevdActivationRecord()
}

/** For a supervisor boot: only a missing file or an explicit null means nothing is active. */
export async function readNephdevdActivationRecordStrict(
  options: ActivationRecordTarget
): Promise<NephdevdActivationRecord> {
  const path = nephdevdActivationPath(options.host, options.remoteHome)
  const read = await readBoundedNephdevdRemoteRecord(options, path, NEPHDEVD_ACTIVATION_RECORD_MAX_BYTES)
  if (read.state === 'absent') {
    return emptyNephdevdActivationRecord()
  }
  const parsed = parseNephdevdActivationRecordStrict(read.raw)
  if (parsed.state !== 'ok') {
    throw new Error(
      `The activation record at ${path} is malformed (${parsed.state === 'absent' ? 'empty' : parsed.reason}).`
    )
  }
  return parsed.record
}

/** Refuse replacement of unreadable records, including schemas written by newer clients. */
export async function writeNephdevdActivationRecord(
  options: ActivationRecordTarget,
  record: NephdevdActivationRecord
): Promise<void> {
  const existing = await readActivationRecordState(options)
  if (existing.state === 'unreadable') {
    throw new Error(`Refusing to overwrite this host's nephdevd activation record: ${existing.reason}`)
  }
  await writeAtomicNephdevdRemoteRecord(
    options,
    nephdevdActivationPath(options.host, options.remoteHome),
    serializeNephdevdActivationRecord(record)
  )
}
