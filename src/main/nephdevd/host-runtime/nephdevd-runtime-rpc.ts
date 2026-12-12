import { NephdevRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { NephdevRuntimeService } from '../../runtime/nephdev-runtime'
import type { NephdevdOptions } from '../serve-startup/nephdevd-start-contract'
import { nephdevdCandidateUncommitted } from '../host-lifecycle/nephdevd-supervisor-channel'
import { resolveNephdevdWebClientRoot } from '../serve-startup/nephdevd-command-arguments'
import {
  clearDesktopRuntimeFallbackPort,
  nephdevdWsPortOptions
} from '../serve-startup/nephdevd-ws-port-policy'

export function createNephdevdRuntimeRpcServer(
  runtime: NephdevRuntimeService,
  userDataPath: string,
  options: NephdevdOptions,
  bindHost: string,
  onRemoteRuntimeClientReady?: () => void
): NephdevRuntimeRpcServer {
  clearDesktopRuntimeFallbackPort(userDataPath)
  return new NephdevRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    fenceUntilCommitted: nephdevdCandidateUncommitted(),
    // Pin operator exposure across restarts; pairing must not silently widen a loopback bind.
    pinnedBindHost: bindHost,
    onRemoteRuntimeClientReady: onRemoteRuntimeClientReady && {
      notify: onRemoteRuntimeClientReady,
      includeForwardedPairings: Boolean(options.pairingAddress)
    },
    serveNetworkSources: {
      allowPublic: options.allowPublic === true,
      refusePublic: options.refusePublic === true,
      pairingAddress: options.pairingAddress ?? null
    },
    webClientRoot: resolveNephdevdWebClientRoot(options.webClientRoot),
    ...nephdevdWsPortOptions(options.port)
  })
}
