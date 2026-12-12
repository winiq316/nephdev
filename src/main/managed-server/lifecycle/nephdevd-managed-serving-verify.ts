import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { NephdevdManagedServing } from './nephdevd-managed-serving'
import { verifyManagedTunnelServing } from './nephdevd-managed-tunnel'

/** Return unverifiable on failures rather than throwing. */
export function verifyNephdevdManagedServing(
  userDataPath: string,
  selector: string
): Promise<NephdevdManagedServing> {
  return Promise.resolve()
    .then(async () => verifyManagedTunnelServing(await resolveEnvironment(userDataPath, selector)))
    .catch((error: unknown) => ({ state: 'unverifiable', detail: String(error) }))
}
