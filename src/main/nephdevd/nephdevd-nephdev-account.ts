import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { botAccountSwitchBlocker } from '../bots/bot-account-switch-blocker'
import { NephdevAccountService } from '../nephdev-profiles/nephdev-account-service'
import { flushUnsavedCloudSessions } from '../nephdev-profiles/cloud-session/profile-cloud-session-owner'
import { installNephdevServerSignIn, NephdevServerSignIn } from '../nephdev-profiles/nephdev-server-sign-in'
import { GoogleConnect, installGoogleConnect } from '../google/google-connect'
import type { BotController } from '../bots/bot-controller'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import type { NephdevdRelay } from './nephdevd-relay'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { nephdevdServedProfileId } from './nephdevd-served-profile'
import type * as NephdevdConnector from './nephdevd-connector'
import { scheduleTeamPolicyRefresh } from '../nephdev-profiles/cloud-auth/team-policy-refresh'

/** The daemon's relay host and its NephDev account, which signs the relay in and out. */
export async function installNephdevdRelayAndAccount(
  runtime: Parameters<typeof installNephdevdNephdevAccount>[0],
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): Promise<NephdevdRelay> {
  const { createNephdevdRelay } = await import('./nephdevd-relay')
  const relay = createNephdevdRelay(registerCleanup)
  installNephdevdNephdevAccount(runtime, relay, registerCleanup)
  return relay
}

/** The daemon's connector host, loaded on first use like its relay. */
export async function installNephdevdConnectorHost(
  ...args: Parameters<typeof NephdevdConnector.installNephdevdConnector>
): Promise<ReturnType<typeof NephdevdConnector.installNephdevdConnector>> {
  const { installNephdevdConnector } = await import('./nephdevd-connector')
  return installNephdevdConnector(...args)
}

/** nephdevd's NephDev account: signed in only through a client that relays the code, never a browser here. */
export function installNephdevdNephdevAccount(
  runtime: {
    bots: Pick<BotController, 'list'>
    serveNephdevProfile: (profileId: string) => void
    getConnectorCloud: () => Pick<
      ConnectorCloud,
      'accountChanged' | 'signOutStarted' | 'signOutFinished' | 'signedIn'
    > | null
  },
  relay: Pick<NephdevdRelay, 'accountChanged' | 'signOutStarted'>,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  /** The profile nephdevd serves, chosen at startup. */
  profileId = nephdevdServedProfileId()
): void {
  if (profileId) {
    runtime.serveNephdevProfile(profileId)
  }
  const account = new NephdevAccountService({
    openBrowser: async () => {
      throw new Error(
        'This server has no browser. Sign it in from a paired client or `nephdev auth login`.'
      )
    },
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => runtime.bots,
      profileId: () => profileId
    }),
    // A sign-out or switch on this server stops its relay and connector at once, as on the desktop.
    hooks: {
      onAuthMutation: () => {
        relay.accountChanged()
        runtime.getConnectorCloud()?.accountChanged()
      },
      onSignedIn: () => runtime.getConnectorCloud()?.signedIn(),
      onBeforeSignOut: () => {
        relay.signOutStarted()
        runtime.getConnectorCloud()?.signOutStarted()
      },
      onAfterSignOut: () => runtime.getConnectorCloud()?.signOutFinished()
    }
  })
  const server = new NephdevServerSignIn({ account })
  installNephdevServerSignIn(server)
  server.startDailyRefresh()
  registerCleanup(scheduleTeamPolicyRefresh(account))
  // A rotation saved only in memory would be replayed after restart and end the session family.
  getAppEnvironment().onWillQuit(flushUnsavedCloudSessions)
  registerCleanup(() => installNephdevServerSignIn(null))
  // No browser here: Google sign-in prints its link and takes the pasted address, or a paired desktop's.
  installGoogleConnect(new GoogleConnect())
  registerCleanup(() => installGoogleConnect(null))
}
