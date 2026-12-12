import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { z } from 'zod'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'
import {
  NEPHDEVD_STOP_RECEIPTS_DIRNAME,
  NephdevdCompletedStopReceiptSchema,
  NephdevdManagedStopRequestSchema,
  NephdevdDaemonRetirementRecordSchema,
  nephdevdManagedStopRequestKey,
  type NephdevdCompletedStopReceipt,
  type NephdevdDaemonRetirementRecord,
  type NephdevdManagedStopRequest
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'

const RECEIPT_MAX_BYTES = 64 * 1024

type ReceiptKind = 'completed' | 'retirement' | 'decision'

export function nephdevdStopReceiptPath(request: NephdevdManagedStopRequest, kind: ReceiptKind): string {
  const { transactionId, instance } = NephdevdManagedStopRequestSchema.parse(request)
  const suffix = kind === 'completed' ? '' : `.${kind}`
  return join(
    dirname(instance.lockPath),
    NEPHDEVD_STOP_RECEIPTS_DIRNAME,
    `${transactionId}${suffix}.json`
  )
}

/** Absent returns null; mismatched request receipts throw. */
export function readNephdevdStopReceipt<T extends { request: NephdevdManagedStopRequest }>(
  request: NephdevdManagedStopRequest,
  kind: ReceiptKind,
  schema: z.ZodType<T>
): T | null {
  const path = nephdevdStopReceiptPath(request, kind)
  try {
    if (!lstatSync(path).isFile()) {
      throw new Error('nephdevd_stop_receipt_unverifiable')
    }
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    throw error
  }
  const receipt = schema.parse(
    JSON.parse(readNodeFileSyncWithinLimit(path, RECEIPT_MAX_BYTES).buffer.toString('utf8'))
  )
  if (nephdevdManagedStopRequestKey(receipt.request) !== nephdevdManagedStopRequestKey(request)) {
    throw new Error('nephdevd_stop_receipt_mismatch')
  }
  return receipt
}

function writeReceipt(request: NephdevdManagedStopRequest, kind: ReceiptKind, receipt: unknown): void {
  if (!writeDurableSecureJsonFile(nephdevdStopReceiptPath(request, kind), receipt)) {
    throw new Error('nephdevd_stop_receipt_permissions_unconfirmed')
  }
}

export function readNephdevdCompletedStopReceipt(
  request: NephdevdManagedStopRequest
): NephdevdCompletedStopReceipt | null {
  return readNephdevdStopReceipt(request, 'completed', NephdevdCompletedStopReceiptSchema)
}

/** Persist only after proven exit and fsync even existing receipts.
 * Missing retirement records remain unverifiable. */
export function persistNephdevdCompletedStopReceipt(
  request: NephdevdManagedStopRequest,
  exitedAt: Date
): NephdevdCompletedStopReceipt {
  const parsed = NephdevdManagedStopRequestSchema.parse(request)
  const retirement = parsed.retireIdleDaemon
    ? (readNephdevdDaemonRetirementRecord(parsed)?.retirement ?? 'unverifiable')
    : undefined
  const receipt = readNephdevdCompletedStopReceipt(parsed) ?? {
    schemaVersion: 1 as const,
    kind: 'nephdevd_managed_stop_completed' as const,
    request: parsed,
    exitedAt: exitedAt.toISOString(),
    ...(retirement ? { retirement } : {})
  }
  writeReceipt(parsed, 'completed', receipt)
  return receipt
}

export function readNephdevdDaemonRetirementRecord(
  request: NephdevdManagedStopRequest
): NephdevdDaemonRetirementRecord | null {
  return readNephdevdStopReceipt(request, 'retirement', NephdevdDaemonRetirementRecordSchema)
}

export function persistNephdevdDaemonRetirementRecord(
  request: NephdevdManagedStopRequest,
  outcome: Pick<NephdevdDaemonRetirementRecord, 'retirement' | 'liveSessions' | 'reason'>
): void {
  writeReceipt(request, 'retirement', {
    schemaVersion: 1,
    kind: 'nephdevd_managed_stop_retirement',
    request: NephdevdManagedStopRequestSchema.parse(request),
    // Name fields explicitly; extra in-process fields would fail the strict schema.
    retirement: outcome.retirement,
    liveSessions: outcome.liveSessions,
    reason: outcome.reason
  })
}
