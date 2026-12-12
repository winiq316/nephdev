/** Use the managed SSH repair gate for refused WSL enrollment: serialize, cap attempts and require the pinned host key. Read new offers inside the local distro. */
import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  findWslHostDeployment,
  refreshWslHostPairing
} from '../../../shared/remote-runtime/host-store/runtime-environment-wsl-host-store'
import type { KnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { readActiveManagedNephdevdReadiness } from '../../managed-server/lifecycle/nephdevd-managed-bound-port'
import {
  ManagedNephdevdPairingRepairs,
  type ManagedNephdevdPairingRepairDeps
} from '../../managed-server/lifecycle/nephdevd-managed-pairing-repair'

import { NephdevdManagedPairingRepairFailedError } from '../../managed-server/lifecycle/nephdevd-managed-pairing-repair-failure'
import { notifyManagedNephdevdPairingRepaired } from '../../managed-server/lifecycle/nephdevd-managed-pairing-repaired-listener'
import type { WslNephdevdHostTarget } from './wsl-nephdevd-host-target'
import { type WslNephdevdHostTransport, createWslNephdevdHostTransport } from './wsl-nephdevd-host-transport'
import type { WslNephdevdPairingRecovery } from './wsl-nephdevd-pairing-identity'

type WslNephdevdHostAccess = { target: WslNephdevdHostTarget; connection: WslNephdevdHostTransport }

export function liveWslNephdevdPairingRepairDeps(
  userDataPath: string
): ManagedNephdevdPairingRepairDeps<WslNephdevdHostAccess> {
  const record = async (environmentId: string) => {
    const found = await findWslHostDeployment(userDataPath, environmentId)
    if (!found) {
      throw new NephdevdManagedPairingRepairFailedError('this server is not a WSL host')
    }
    return found
  }
  return {
    resolve: async (environmentId) => await resolveEnvironment(userDataPath, environmentId),
    connect: async (environment: KnownRuntimeEnvironment) => {
      const target: WslNephdevdHostTarget = {
        kind: 'wsl',
        id: environment.id,
        distro: (await record(environment.id)).distro,
        label: environment.name
      }
      return { target, connection: createWslNephdevdHostTransport({ target }) }
    },
    readReadiness: async (access) => {
      try {
        return await readActiveManagedNephdevdReadiness(access)
      } finally {
        access.connection.dispose()
      }
    },
    ports: async (environment) => {
      const found = await findWslHostDeployment(userDataPath, environment.id)
      return found ? { localPort: found.localPort, remotePort: found.remotePort } : null
    },
    refresh: async (environmentId, pairingCode) => {
      const { localPort, remotePort } = await record(environmentId)
      return (
        await refreshWslHostPairing(userDataPath, environmentId, {
          pairingCode,
          localPort,
          remotePort
        })
      ).environment
    },
    repaired: notifyManagedNephdevdPairingRepaired,
    now: Date.now
  }
}

/** One gate per desktop, so the cap and a standing failure hold across every WSL connect. */
export function createWslNephdevdPairingRecovery(
  userDataPath: string,
  deps: ManagedNephdevdPairingRepairDeps<WslNephdevdHostAccess> = liveWslNephdevdPairingRepairDeps(
    userDataPath
  )
): Omit<WslNephdevdPairingRecovery, 'environmentId'> {
  return { repairs: new ManagedNephdevdPairingRepairs(deps), resolve: deps.resolve }
}
