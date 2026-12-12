import type { Store } from '../../loading-store/store'
import {
  listNephdevdMigrationSourceCutovers,
  setNephdevdMigrationJournalChangeListener
} from '../cutover-journals/nephdevd-migration-cutover-journal'

export function installNephdevdMigrationScrollbackRetention(
  userDataPath: string,
  store: Pick<Store, 'syncNephdevdMigrationScrollbackRetention'>
): void {
  const sync = (path: string): void => {
    try {
      // Retain bytes until durable commit/abort; closed tabs must still upload on retry.
      const pending = listNephdevdMigrationSourceCutovers(path).filter(
        (cutover) => cutover.phase === 'source-fenced' || cutover.phase === 'destination-staged'
      )
      store.syncNephdevdMigrationScrollbackRetention(pending.map((cutover) => cutover.manifest))
    } catch (error) {
      // An unreadable journal keeps whatever is held; releasing on a guess could lose bytes.
      console.warn('[nephdevd-migration] Could not sync scrollback retention:', error)
    }
  }
  setNephdevdMigrationJournalChangeListener(sync)
  sync(userDataPath)
}
