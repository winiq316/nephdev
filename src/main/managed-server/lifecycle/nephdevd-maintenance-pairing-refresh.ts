import { refreshManagedNephdevdPairing } from '../../../shared/remote-runtime/host-store/runtime-environment-managed-nephdevd-store'
import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  getNephdevdSshDeployment,
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { ServeReadiness } from '../../server/serve-readiness'
import { tunneledNephdevdPairingCode } from './nephdevd-tunneled-pairing'

/** Saves the pairing a managed server published after an update, rollback or restart. */
export async function refreshMaintainedNephdevdPairing(
  userDataPath: string,
  environmentId: string,
  readiness: ServeReadiness
): Promise<KnownRuntimeEnvironment> {
  // Reuse the enrolled grant after restart so pairing cannot replace this desktop’s identity (#29042).
  // Re-read because census may have repaired pairing or moved the tunnel port meanwhile.
  const current = await resolveEnvironment(userDataPath, environmentId)
  const localPort = getNephdevdSshDeployment(current)?.localPort
  if (localPort === undefined) {
    throw new Error('This server is no longer managed over SSH.')
  }
  const enrolled = getPreferredPairingOffer(current)
  const pairingCode = tunneledNephdevdPairingCode(readiness, localPort, enrolled)
  return await refreshManagedNephdevdPairing(userDataPath, environmentId, pairingCode)
}
