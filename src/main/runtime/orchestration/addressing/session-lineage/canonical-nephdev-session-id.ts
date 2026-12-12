import {
  isNephdevSessionId,
  type NephdevSessionId
} from '../../../../../shared/agent-session/identity/nephdev-session-address'
import {
  clearedInto,
  readAgentSessionRecordStore,
  type AgentSessionRecordReader
} from './structured-session-lineage'

type ClearLineageReader = Pick<
  AgentSessionRecordReader,
  'listRecords' | 'lineageRevision' | 'listClearedFrom' | 'latestClearedFrom'
>

/** Address by the /clear root to preserve Runs and mail; without records, retain the supplied id. */
export function canonicalNephdevSessionId(
  nephdevSessionId: NephdevSessionId,
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): NephdevSessionId {
  return createCanonicalNephdevSessionResolver(store)(nephdevSessionId)
}

/** A chat row's NephDev session ID: its conversation's /clear root, from one lineage index. */
export function createChatNephdevSessionIdResolver(
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): (sessionId: string) => string {
  const root = createCanonicalNephdevSessionResolver(store)
  return (sessionId) => (isNephdevSessionId(sessionId) ? root(sessionId) : sessionId)
}

/** Clear edges per lineage revision: mail checks ask per message, and must not rescan every record each time. */
const clearEdgesByRevision = new WeakMap<object, ReadonlyMap<string, string>>()

export function createCanonicalNephdevSessionResolver(
  store: ClearLineageReader | null
): (id: NephdevSessionId) => NephdevSessionId {
  if (!store) {
    return (id) => id
  }
  if (store.latestClearedFrom) {
    return (id) =>
      canonicalNephdevSessionFromPredecessor(
        id,
        (session) => store.latestClearedFrom!(session) ?? undefined
      )
  }
  if (store.listClearedFrom) {
    return (id) =>
      canonicalNephdevSessionFromPredecessor(id, (session) => store.listClearedFrom!(session).at(-1))
  }
  const revision = store.lineageRevision?.()
  let clearedFrom = revision ? clearEdgesByRevision.get(revision) : undefined
  if (!clearedFrom) {
    const edges = new Map<string, string>()
    for (const record of store.listRecords()) {
      const next = clearedInto(record)
      if (next) {
        edges.set(next, record.sessionId)
      }
    }
    clearedFrom = edges
    if (revision) {
      clearEdgesByRevision.set(revision, edges)
    }
  }
  const edges = clearedFrom
  return (id) => canonicalNephdevSessionFromEdges(id, edges)
}

export function canonicalNephdevSessionFromEdges(
  nephdevSessionId: NephdevSessionId,
  clearedFrom: ReadonlyMap<string, string>
): NephdevSessionId {
  return canonicalNephdevSessionFromPredecessor(nephdevSessionId, (id) => clearedFrom.get(id))
}

function canonicalNephdevSessionFromPredecessor(
  nephdevSessionId: NephdevSessionId,
  predecessor: (id: string) => string | undefined
): NephdevSessionId {
  // The visited set bounds corrupt chains; valid clear lineage is acyclic.
  let root: string = nephdevSessionId
  const earlier = new Set([root])
  let prior = predecessor(root)
  while (prior && !earlier.has(prior)) {
    earlier.add(prior)
    root = prior
    prior = predecessor(root)
  }
  // Record ids are minted as NephDev session ids; one that is not cannot name the conversation.
  return isNephdevSessionId(root) ? root : nephdevSessionId
}
