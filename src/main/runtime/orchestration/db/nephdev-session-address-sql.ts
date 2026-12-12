import { NEPHDEV_SESSION_ADDRESS_PREFIX } from '../../../../shared/agent-session/identity/nephdev-session-address-prefix'

/** Format bare ids as session addresses (NULL stays NULL); never strip addresses and risk matching handles or Runs. */
export function nephdevSessionAddressSql(nephdevSessionIdSql: string): string {
  return `('${NEPHDEV_SESSION_ADDRESS_PREFIX}' || ${nephdevSessionIdSql})`
}

/** The bare id a session address names, NULL for anything else; comparing ids lets the id index serve. */
export function nephdevSessionIdOfAddressSql(addressSql: string): string {
  return `(CASE WHEN substr(${addressSql}, 1, ${NEPHDEV_SESSION_ADDRESS_PREFIX.length}) = '${NEPHDEV_SESSION_ADDRESS_PREFIX}'
    THEN substr(${addressSql}, ${NEPHDEV_SESSION_ADDRESS_PREFIX.length + 1}) END)`
}
