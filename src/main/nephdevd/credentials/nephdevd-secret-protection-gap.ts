export const NEPHDEVD_PLAINTEXT_SECRETS_ENV = 'NEPHDEV_HEADLESS_SECRET_STORE'

export function describeNephdevdPlaintextOptOut(): string {
  return (
    `${NEPHDEVD_PLAINTEXT_SECRETS_ENV}=plaintext is set, so NephDev's headless server stores ` +
    'credentials unencrypted on this host.'
  )
}

export function describeNephdevdDisposableProfile(): string {
  return (
    "NephDev's headless server is running from a temporary profile, so it stores credentials " +
    'unencrypted and leaves the saved credential key and existing credentials untouched.'
  )
}

/** Machine IDs are public; adjacent keys do not protect against copying the whole account or backup. */
export function describeNephdevdHostKeyGap(hostBound: boolean): string {
  const binding = hostBound ? ', mixed with this machine ID' : ''
  return (
    "NephDev's headless server seals credentials with a key kept beside them in its private " +
    `credential directory${binding}. Anyone who can read this account's files on this host, or a ` +
    'backup of them, can unseal them.'
  )
}

export function describeNephdevdSealingUnavailable(reason: string, stateFile: string): string {
  return (
    `NephDev's headless server cannot unseal its credentials: ${reason}. Saved credentials are kept ` +
    `as they are and new ones are refused until this is fixed and the server restarts. To start ` +
    `over and reconnect every integration, delete ${stateFile}.`
  )
}
