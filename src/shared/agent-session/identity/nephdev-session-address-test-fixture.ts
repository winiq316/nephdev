import { isNephdevSessionId, type NephdevSessionId } from './nephdev-session-address'

/** A literal NephDev session id for a test, checked by the same predicate production uses. */
export function testNephdevSessionId(id: string): NephdevSessionId {
  if (!isNephdevSessionId(id)) {
    throw new Error(`Not an NephDev session id: ${id}`)
  }
  return id
}
