import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { installConnectorHost } from '../connector-cloud/connector-host-install'
import type { Store } from '../persistence/loading-store/store'
import type { NephdevRuntimeService } from '../runtime/nephdev-runtime'
import type { BackendServiceCleanup } from '../backend/service-composition'

/** nephdevd's connector, as its own NephDev account and install id; installed before RPC admits a sign-in. */
export function installNephdevdConnector(
  runtime: NephdevRuntimeService,
  store: Store,
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): { connect: () => void } {
  let stopping = false
  const host = installConnectorHost({
    runtime,
    store,
    userDataPath: getAppEnvironment().getPath('userData'),
    kind: 'serve',
    isFenced: () => stopping
  })
  return {
    // nephdevd applies no persisted proxy, so it connects once its RPC is up. Call it after RPC and
    // automations register their cleanups: cleanups run newest first, so the fence comes before both.
    connect: () => {
      registerCleanup(async () => {
        stopping = true
        runtime.getConnectorCloud()?.fence()
        host.stop()
        // Records of which Slack drawing each bot shows get one bounded last try before exit.
        await runtime.bots.slackIcons.shownRecords.finalSave()
      })
      runtime.getConnectorCloud()?.connect()
    }
  }
}
