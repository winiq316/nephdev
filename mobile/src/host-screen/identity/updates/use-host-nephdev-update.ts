import { useCallback, useSyncExternalStore } from 'react'
import {
  readHostNephdevUpdateState,
  subscribeHostNephdevUpdate,
  subscribeHostNephdevUpdates,
  type HostNephdevUpdate
} from './host-nephdev-update'

/** The version a restart the phone asked for is heading to, while the computer is away. */
export function useHostNephdevRestartingTo(key: string): string | null {
  const restartingTo = (): string | null => {
    const entry = readHostNephdevUpdateState(key).entry
    return entry?.phase === 'restarting' ? entry.targetVersion : null
  }
  return useSyncExternalStore(useKeySubscription(key), restartingTo, restartingTo)
}

/** The keys among these whose update passes `due`, joined by newlines: a string, so only a change in
 *  that set re-renders. */
export function useDueHostNephdevUpdateKeys(
  keys: readonly string[],
  due: (update: HostNephdevUpdate) => boolean
): string {
  const dueKeys = (): string => keys.filter((key) => due(readHostNephdevUpdateState(key))).join('\n')
  return useSyncExternalStore(subscribeHostNephdevUpdates, dueKeys, dueKeys)
}

export function useHostNephdevUpdate(key: string): HostNephdevUpdate {
  const snapshot = (): HostNephdevUpdate => readHostNephdevUpdateState(key)
  return useSyncExternalStore(useKeySubscription(key), snapshot, snapshot)
}

function useKeySubscription(key: string): (listener: () => void) => () => void {
  return useCallback((listener: () => void) => subscribeHostNephdevUpdate(key, listener), [key])
}
