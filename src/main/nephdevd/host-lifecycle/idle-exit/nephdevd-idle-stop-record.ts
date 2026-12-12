// Consume clean idle-stop evidence once; discard failed stops so later crashes cannot inherit it.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  NEPHDEVD_IDLE_STOP_RECORD_FILENAME,
  NephdevdIdleStopRecordSchema,
  type NephdevdIdleStopRecord
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-idle-exit'
import type { NephdevdIdleExitEvidence } from './nephdevd-idle-exit-monitor'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

const RECORD_MAX_BYTES = 16 * 1024

export function nephdevdIdleStopRecordPath(userDataPath: string): string {
  return join(userDataPath, NEPHDEVD_IDLE_STOP_RECORD_FILENAME)
}

export function writeNephdevdIdleStopRecord(
  userDataPath: string,
  evidence: NephdevdIdleExitEvidence,
  version: string
): void {
  const record: NephdevdIdleStopRecord = {
    schemaVersion: 1,
    kind: 'nephdevd_idle_stop',
    pid: process.pid,
    version,
    quietSince: new Date(evidence.quietSince).toISOString(),
    stoppedAt: new Date(evidence.stoppedAt).toISOString(),
    idleTimeoutMs: evidence.timeoutMs
  }
  if (!writeDurableSecureJsonFile(nephdevdIdleStopRecordPath(userDataPath), record)) {
    throw new Error('nephdevd_idle_stop_record_permissions_unconfirmed')
  }
}

export function consumeNephdevdIdleStopRecord(userDataPath: string): NephdevdIdleStopRecord | null {
  const path = nephdevdIdleStopRecordPath(userDataPath)
  let record: NephdevdIdleStopRecord | null = null
  try {
    const raw = readNodeFileSyncWithinLimit(path, RECORD_MAX_BYTES).buffer.toString('utf8')
    record = NephdevdIdleStopRecordSchema.parse(JSON.parse(raw))
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    console.error('[nephdevd] ignoring an unreadable idle-stop record:', error)
  }
  rmSync(path, { force: true })
  return record
}

export function discardNephdevdIdleStopRecord(userDataPath: string): void {
  rmSync(nephdevdIdleStopRecordPath(userDataPath), { force: true })
}
