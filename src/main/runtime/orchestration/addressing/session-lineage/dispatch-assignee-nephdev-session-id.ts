import {
  parseNephdevSessionAddress,
  type NephdevSessionId
} from '../../../../../shared/agent-session/identity/nephdev-session-address'
import { structuredWorkerNephdevSessionIdForIncarnation } from '../../terminal-authority/structured-sessions/structured-worker-identity'
import { canonicalNephdevSessionId } from './canonical-nephdev-session-id'

/** Resolve structured incarnations or chat addresses to bare session ids; PTYs have none. */
export function dispatchAssigneeNephdevSessionId(assignee: {
  handle: string
  processIncarnation: string | null | undefined
}): NephdevSessionId | null {
  const nephdevSessionId =
    structuredWorkerNephdevSessionIdForIncarnation(assignee.processIncarnation) ??
    parseNephdevSessionAddress(assignee.handle)
  return nephdevSessionId === null ? null : canonicalNephdevSessionId(nephdevSessionId)
}
