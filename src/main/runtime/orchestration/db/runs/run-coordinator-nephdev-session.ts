import { nephdevSessionAddressSql } from '../nephdev-session-address-sql'
import type { NephdevSessionId } from '../../../../../shared/agent-session/identity/nephdev-session-address'
import type { RunRow } from '../orchestration-records'

type RunCoordinatorNephdevSessionFields = Pick<
  RunRow,
  'coordinator_nephdev_session_id' | 'coordinator_nephdev_session_id_generation' | 'consumer_generation'
>

/** Count a coordinator session id only at its stamped consumer generation; older writers bump generation without clearing it. */
export function currentRunCoordinatorNephdevSessionId(
  run: RunCoordinatorNephdevSessionFields
): NephdevSessionId | null {
  return run.coordinator_nephdev_session_id_generation === run.consumer_generation
    ? run.coordinator_nephdev_session_id
    : null
}

/** The same rule in SQL, for a `runs` row named `row` (a table name, alias, or `NEW`). */
export function currentRunCoordinatorNephdevSessionIdSql(row: string): string {
  return `(CASE WHEN ${row}.coordinator_nephdev_session_id_generation = ${row}.consumer_generation
    THEN ${row}.coordinator_nephdev_session_id END)`
}

/** The coordinator's `nephdev_session_id:<id>` address in SQL; NULL when it has no current NephDev session id. */
export function currentRunCoordinatorSessionAddressSql(row: string): string {
  return nephdevSessionAddressSql(currentRunCoordinatorNephdevSessionIdSql(row))
}
