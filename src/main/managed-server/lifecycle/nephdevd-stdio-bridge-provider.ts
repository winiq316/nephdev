// Lost channels drop their sockets but keep the listener; tunnel reconnect logic owns recovery.
import { NephdevdStdioBridgeUnavailableError } from '../../nephdevd/diagnostics/nephdevd-host-unavailable'
import type { NephdevdHostTransport } from '../install/nephdevd-host-transport'
import {
  checkNephdevdStdioBridge,
  openNephdevdStdioBridgeChannel,
  resolveNephdevdStdioBridge,
  type NephdevdStdioBridge
} from './nephdevd-stdio-bridge'
import { listenNephdevdStdioBridge } from './nephdevd-stdio-bridge-listener'

import type { RemoteCommandChannel } from '../install/remote-install-transport'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import type {
  PortForwardStartOptions,
  SshPortForwardProvider,
  StartedPortForward
} from '../../ssh/port-forwarding/ssh-port-forward-provider'

export type NephdevdStdioBridgeDependencies = {
  resolveBridge: (conn: NephdevdHostTransport, port: number) => Promise<NephdevdStdioBridge>
  checkBridge: (conn: NephdevdHostTransport, bridge: NephdevdStdioBridge) => Promise<unknown>
  openChannel: (conn: NephdevdHostTransport, bridge: NephdevdStdioBridge) => Promise<RemoteCommandChannel>
}

export const NEPHDEVD_STDIO_BRIDGE_DEPENDENCIES: NephdevdStdioBridgeDependencies = {
  resolveBridge: resolveNephdevdStdioBridge,
  checkBridge: checkNephdevdStdioBridge,
  openChannel: openNephdevdStdioBridgeChannel
}

export class NephdevdStdioBridgePortForwardProvider implements SshPortForwardProvider {
  constructor(
    private readonly dependencies: NephdevdStdioBridgeDependencies = NEPHDEVD_STDIO_BRIDGE_DEPENDENCIES
  ) {}

  canHandle(conn: SshConnection): boolean {
    return conn.getClient() !== null || conn.usesSystemSshTransport()
  }

  start(conn: SshConnection, options: PortForwardStartOptions): Promise<StartedPortForward> {
    return startNephdevdStdioBridge(conn, options, this.dependencies)
  }
}

export async function startNephdevdStdioBridge(
  host: NephdevdHostTransport,
  options: PortForwardStartOptions,
  deps: NephdevdStdioBridgeDependencies,
  maxChannels?: number
): Promise<StartedPortForward> {
  let bridge: Promise<NephdevdStdioBridge> | null = null
  // Retry failed bridge resolution on the next socket.
  const resolveBridge = (): Promise<NephdevdStdioBridge> => {
    bridge ??= deps.resolveBridge(host, options.remotePort).catch((error: unknown) => {
      bridge = null
      throw error
    })
    return bridge
  }
  try {
    await deps.checkBridge(host, await resolveBridge())
  } catch (error) {
    if (error instanceof NephdevdStdioBridgeUnavailableError) {
      throw error
    }
    // Lost contact does not prove bridge absence; let new sockets resolve it again.
    console.warn('[ssh] NephDev stdio bridge check was unverifiable:', error)
  }
  return listenNephdevdStdioBridge(
    options,
    async () => {
      const resolved = await resolveBridge()
      return { channel: await deps.openChannel(host, resolved), mode: resolved.mode }
    },
    maxChannels
  )
}
