import {
  nephdevdActivationTransactionPath,
  parseNephdevdActivationTransaction,
  serializeNephdevdActivationTransaction,
  type NephdevdActivationTransaction
} from './nephdevd-activation-transaction'
import {
  readBoundedNephdevdRemoteRecord,
  writeAtomicNephdevdRemoteRecord
} from '../install/nephdevd-remote-record-file'
import type { NephdevdRemoteExecTarget } from '../install/nephdevd-remote-runtime-control'
import { currentNephdevdFence } from './nephdevd-activation-fence-scope'

const NEPHDEVD_ACTIVATION_TRANSACTION_MAX_BYTES = 64 * 1024

type NephdevdActivationTransactionStoreOptions = NephdevdRemoteExecTarget & { remoteHome: string }

/** Only verified absence returns null; unreadable journals retain the fence. */
export async function readNephdevdActivationTransaction(
  options: NephdevdActivationTransactionStoreOptions
): Promise<NephdevdActivationTransaction | null> {
  const read = await readBoundedNephdevdRemoteRecord(
    options,
    nephdevdActivationTransactionPath(options.host, options.remoteHome),
    NEPHDEVD_ACTIVATION_TRANSACTION_MAX_BYTES
  )
  const parsed = parseNephdevdActivationTransaction(read.state === 'present' ? read.raw : null)
  if (parsed.state === 'unreadable') {
    throw new Error(`Cannot read this host's nephdevd activation transaction: ${parsed.reason}`)
  }
  return parsed.state === 'ok' ? parsed.transaction : null
}

/** Stamp each write with its fence generation so release cannot delete another holder's journal. */
export function writeNephdevdActivationTransaction(
  options: NephdevdActivationTransactionStoreOptions,
  transaction: NephdevdActivationTransaction
): Promise<void> {
  const fenceToken = currentNephdevdFence()?.token
  return writeAtomicNephdevdRemoteRecord(
    options,
    nephdevdActivationTransactionPath(options.host, options.remoteHome),
    serializeNephdevdActivationTransaction(fenceToken ? { ...transaction, fenceToken } : transaction)
  )
}
