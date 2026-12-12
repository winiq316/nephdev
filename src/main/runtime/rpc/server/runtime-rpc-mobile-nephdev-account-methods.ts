/** The host's own NephDev account sign-in, which a phone runs on the host it names; spread into the
 *  execution-host routes. Signing in/out needs the same power as running commands on the host. */
export const MOBILE_NEPHDEV_ACCOUNT_RPC_METHODS = [
  'nephdevAccount.selectOrg',
  'nephdevAccount.signIn.cancel',
  'nephdevAccount.signIn.complete',
  'nephdevAccount.signIn.start',
  'nephdevAccount.signIn.wait',
  'nephdevAccount.signOut',
  'nephdevAccount.status',
  'nephdevAccount.subscribe',
  'nephdevAccount.unsubscribe'
] as const
