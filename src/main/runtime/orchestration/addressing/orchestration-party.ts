import {
  formatNephdevSessionAddress,
  isNephdevSessionId,
  parseNephdevSessionAddress,
  type NephdevSessionId
} from '../../../../shared/agent-session/identity/nephdev-session-address'
import { ORCHESTRATION_SESSION_CALLER_ERROR_CODES as CODES } from '../../../../shared/orchestration/orchestration-session-caller-codes'
import {
  isRecordedStructuredWorkerSession,
  resolveStructuredWorkerIdentity,
  resolveStructuredWorkerIdentityForRoot
} from '../terminal-authority/structured-sessions/structured-worker-authority'
import type { StructuredWorkerIdentity } from '../terminal-authority/structured-sessions/structured-worker-identity'
import { canonicalNephdevSessionId } from './session-lineage/canonical-nephdev-session-id'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { SessionPartyReader } from './session-party-reader'
import { mailboxAddressOf } from './orchestration-caller-identity'
import type { OrchestrationPartyIdentity as OrchestrationParty } from '../../../../shared/orchestration/mailbox/orchestration-party-identity'
import { OrchestrationError } from '../orchestration-error'

/** A party named by an NephDev session id: a structured worker, or a chat. */
export type OrchestrationSessionParty = OrchestrationParty &
  Readonly<{ nephdevSessionId: NephdevSessionId }>

const NO_EFFECTS = { effectsApplied: false } as const

/** Every param naming a party other than the caller; a new one is added here with its own test. */
export const ORCHESTRATION_TARGET_PARAM: Readonly<
  Record<string, 'to' | 'terminal' | 'sessionId' | 'address'>
> = {
  'orchestration.send': 'to',
  'orchestration.ask': 'to',
  'orchestration.dispatch': 'to',
  'orchestration.inbox': 'terminal',
  'orchestration.sessionAddress': 'sessionId',
  'orchestration.partyLocation': 'address',
  'orchestration.partyOpen': 'address',
  'orchestration.workerStart': 'terminal'
}

/** The party an NephDev session id names. Throws when it is a worker this host lost the identity of. */
export function resolveNephdevSessionParty(
  nephdevSessionId: NephdevSessionId,
  db: SessionPartyReader | null | undefined,
  store?: Parameters<typeof canonicalNephdevSessionId>[1]
): OrchestrationSessionParty {
  const id = canonicalNephdevSessionId(nephdevSessionId, store)
  const worker = resolveStructuredWorkerIdentityForRoot(id, db)
  const party = sessionPartyFromWorkerIdentity(
    id,
    worker,
    !worker && Boolean(db && isRecordedStructuredWorkerSession(id, db))
  )
  if (!party) {
    // Without its handle, one worker would split into two parties and bind as a chat.
    throw new OrchestrationError(
      CODES.notLive,
      `Agent session ${id} is a structured worker whose worker identity this host no longer has, so orchestration cannot address it. No effects were applied.`,
      NO_EFFECTS
    )
  }
  return party
}

export function sessionPartyFromWorkerIdentity(
  id: NephdevSessionId,
  worker: Pick<StructuredWorkerIdentity, 'handle' | 'paneKey'> | null,
  recordedWorker: boolean
): OrchestrationSessionParty | undefined {
  if (!worker && recordedWorker) {
    return undefined
  }
  const key = { terminalHandle: worker?.handle ?? null, nephdevSessionId: id }
  return {
    ...key,
    address: mailboxAddressOf(key) ?? formatNephdevSessionAddress(id),
    paneKey: worker?.paneKey ?? null
  }
}

/** The party an address names; a PTY handle is itself and costs no lookup. */
export function resolveOrchestrationParty(
  address: string,
  db: OrchestrationDb | null | undefined
): OrchestrationParty {
  const nephdevSessionId = parseNephdevSessionAddress(address)
  if (nephdevSessionId) {
    return resolveNephdevSessionParty(nephdevSessionId, db)
  }
  const worker = resolveStructuredWorkerIdentity(address, db)
  return {
    address,
    terminalHandle: address,
    paneKey: worker?.paneKey ?? null,
    nephdevSessionId:
      worker && isNephdevSessionId(worker.sessionId) ? canonicalNephdevSessionId(worker.sessionId) : null
  }
}

/** How a preamble names a party: a session by its NephDev session ID (its `/clear` root), else its handle. */
export function nephdevSessionIdOrHandle(
  address: string,
  db: OrchestrationDb | null | undefined
): string {
  const { nephdevSessionId } = resolveOrchestrationParty(address, db)
  return nephdevSessionId === null ? address : formatNephdevSessionAddress(nephdevSessionId)
}

/** A caller named by a param: naming a chat's address proves nothing, unlike its own session id. */
export function resolveDeclaredCallerParty(
  address: string,
  db: OrchestrationDb | null | undefined
): OrchestrationParty {
  const party = resolveOrchestrationParty(address, db)
  if (party.terminalHandle === null) {
    throw new OrchestrationError(
      CODES.chatNotDeclarable,
      `Agent session ${party.nephdevSessionId} is a chat, and a chat is identified only by the NephDev session ID its own environment sends, never by naming it. No effects were applied.`,
      NO_EFFECTS
    )
  }
  return party
}

/** Resolve terminals, workers and chats; chat assignments use the /clear root address for later reports. */
export function resolveDispatchAssigneeParty(
  address: string,
  db: OrchestrationDb | null | undefined
): OrchestrationParty {
  return resolveOrchestrationParty(address, db)
}
