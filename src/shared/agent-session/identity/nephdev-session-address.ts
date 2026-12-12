import { isAgentSessionId } from './agent-session-id'
import { isTerminalHandle } from '../../terminal/terminal-handle-prefix'
import { NEPHDEV_SESSION_ADDRESS_PREFIX } from './nephdev-session-address-prefix'

/** NephDev-minted structured session identity (record id/NEPHDEV_AGENT_SESSION_ID), never provider identity. Orchestration stores bare lineage-root ids after /clear,
 * not live replacement ids; derive mail spelling nephdev_session_id:<id> alongside run:/dispatch: addresses.
 * Resolve execution location from records. PTYs have no id today; never use pane keys because later agents inherit panes. */

declare const nephdevSessionIdBrand: unique symbol
declare const nephdevSessionAddressBrand: unique symbol

/** A bare NephDev session id; only `isNephdevSessionId` and `parseNephdevSessionAddress` produce one. */
export type NephdevSessionId = string & { readonly [nephdevSessionIdBrand]: true }
/** An `nephdev_session_id:<id>` mail address; only `formatNephdevSessionAddress` produces one. */
export type NephdevSessionAddress = string & { readonly [nephdevSessionAddressBrand]: true }

export function isNephdevSessionId(id: string): id is NephdevSessionId {
  return isAgentSessionId(id) && !isTerminalHandle(id)
}

/** A plain random UUID; the agent is on the record, never in the ID. */
export function createNephdevSessionId(randomUuid: () => string): NephdevSessionId {
  const id = randomUuid()
  // Always true for a UUID; the check brands the id without a type assertion.
  if (!isNephdevSessionId(id)) {
    throw new Error(`Not an NephDev session id: ${id}`)
  }
  return id
}

export function formatNephdevSessionAddress(nephdevSessionId: NephdevSessionId): NephdevSessionAddress {
  const address = `${NEPHDEV_SESSION_ADDRESS_PREFIX}${nephdevSessionId}`
  // Always true for a checked id; the check brands the address without a type assertion.
  if (!isNephdevSessionAddress(address)) {
    throw new Error(`Not an NephDev session id: ${nephdevSessionId}`)
  }
  return address
}

/** The bare NephDev session id of an `nephdev_session_id:<id>` address; anything else reads as null. */
export function parseNephdevSessionAddress(address: string | null | undefined): NephdevSessionId | null {
  if (!address?.startsWith(NEPHDEV_SESSION_ADDRESS_PREFIX)) {
    return null
  }
  const id = address.slice(NEPHDEV_SESSION_ADDRESS_PREFIX.length)
  return isNephdevSessionId(id) ? id : null
}

function isNephdevSessionAddress(address: string): address is NephdevSessionAddress {
  return parseNephdevSessionAddress(address) !== null
}
