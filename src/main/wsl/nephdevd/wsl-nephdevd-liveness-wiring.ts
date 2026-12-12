/** C7 supplies visible demand; these production probes serve the WSL liveness supervisor. */
import {
  probeThenWatchWslNephdevdBridges,
  type WslNephdevdBridgeActivity
} from './wsl-nephdevd-bridge-activity'
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import {
  type NephdevdTerminalCensus,
  UNVERIFIABLE_NEPHDEVD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import { requestNephdevdTerminalCensus } from '../../managed-server/lifecycle/nephdevd-terminal-census-client'
import { subscribeSystemPowerLifecycle } from '../../power/system-power-lifecycle'
import {
  deferUntilWslDistroRunning,
  readSettledConfirmedRunningWslDistros
} from '../discovery/wsl-background-distro-gate'
import { readWslNephdevdLivenessRunning } from './wsl-nephdevd-liveness-running-read'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { readWslGuestIdentity } from '../execution/wsl-guest-process-identity'
import type { WslNephdevdConnection } from './wsl-nephdevd-connection-types'
import type { WslNephdevdConnectionManager } from './wsl-nephdevd-connection'
import { defaultWslNephdevdEnvironmentId } from './wsl-nephdevd-deploy'
import { requireConfirmedRunning } from './wsl-nephdevd-connection-errors'
import { WslNephdevdLivenessSupervisor } from './wsl-nephdevd-liveness-supervisor'
import { createWslNephdevdHostTransport } from './wsl-nephdevd-host-transport'
import { openWslNephdevdWatch } from './wsl-nephdevd-watch'
import { isWslHostIdleStopped } from '../host-lifecycle/wsl-host-idle-stop'

function transportFor(distro: string, environmentId = defaultWslNephdevdEnvironmentId(distro)) {
  return createWslNephdevdHostTransport({
    target: { kind: 'wsl', id: environmentId, distro, label: distro }
  })
}

/** Every session counts (activation time 0): liveness asks how many survived, not how new. */
function collectWslNephdevdCensus(connection: WslNephdevdConnection): Promise<NephdevdTerminalCensus> {
  const offer = parsePairingCode(connection.pairingOffer)
  return offer
    ? requestNephdevdTerminalCensus(pairedRuntimeConnectionFromOffer(offer), 0)
    : Promise.resolve(UNVERIFIABLE_NEPHDEVD_TERMINAL_CENSUS)
}

export function createWslNephdevdLivenessSupervisor(options: {
  manager: WslNephdevdConnectionManager
  bridgeActivity: WslNephdevdBridgeActivity
  holder: WslDistroHolder
  hasUserVisibleWork: (distro: string) => boolean | Promise<boolean>
}): WslNephdevdLivenessSupervisor {
  return new WslNephdevdLivenessSupervisor({
    manager: options.manager,
    readRunning: readWslNephdevdLivenessRunning,
    readIdentity: (distro, nephdevdPid) => readWslGuestIdentity(transportFor(distro), nephdevdPid),
    openWatch: (connection) =>
      probeThenWatchWslNephdevdBridges(
        () =>
          openWslNephdevdWatch(
            transportFor(connection.distro, connection.environmentId),
            connection.remotePort
          ),
        options.bridgeActivity,
        connection.environmentId
      ),
    collectCensus: collectWslNephdevdCensus,
    hasUserVisibleWork: options.hasUserVisibleWork,
    // Registered hosts use the default id; the idle-stop close lands before the exit's settle ends.
    wasIdleStopped: (distro) => isWslHostIdleStopped(defaultWslNephdevdEnvironmentId(distro)),
    deferUntilRunning: deferUntilWslDistroRunning,
    requireRunning: async (distro) =>
      requireConfirmedRunning(await readSettledConfirmedRunningWslDistros(distro), distro),
    // Liveness is background work: the holder may re-spawn only into a distro that runs (E9).
    ensureHolder: (distro) =>
      options.holder.ensureHeld(distro, {
        requireRunning: async () =>
          requireConfirmedRunning(await readSettledConfirmedRunningWslDistros(distro), distro)
      }),
    subscribePower: subscribeSystemPowerLifecycle
  })
}
