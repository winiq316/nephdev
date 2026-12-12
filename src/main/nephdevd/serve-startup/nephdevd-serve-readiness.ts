import type { ServeReadiness } from '../../server/serve-readiness'
import type { NephdevRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { buildServePairingReadiness } from '../../server/serve-pairing-readiness'
import type { NephdevdHealth } from '../diagnostics/nephdevd-health'
import type { NephdevdOptions } from './nephdevd-start-contract'

export async function buildNephdevdServeReadiness(input: {
  options: NephdevdOptions
  runtimeId: string
  rpc: Pick<NephdevRuntimeRpcServer, 'getWebSocketEndpoint' | 'createPairingOffer'>
  collectHealth: () => Promise<NephdevdHealth>
}): Promise<ServeReadiness> {
  return {
    runtimeId: input.runtimeId,
    ...(await buildServePairingReadiness(input.options, input.rpc)),
    // WSL CLI reconciliation runs only in desktop launch, so no repair is pending here.
    managedWslCliReconciliation: 'settled',
    // Deployers inspect readiness health to reject hosts whose terminal daemon is unavailable.
    health: await input.collectHealth()
  }
}
