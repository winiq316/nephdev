import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { resolveNephdevdDeploymentTargetFacts } from '../install/nephdevd-deployment-target'
import { NephdevdHostUnsupportedError } from '../../nephdevd/diagnostics/nephdevd-host-unavailable'
import type { NephdevdHostTransport } from '../install/nephdevd-host-transport'
import { pinnedRuntimeTargetForHost } from '../install/pinned-runtime-host-target'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/** Lets a caller that knows the host kind add its own fix; the message is the one SSH shows. */
export class NephdevdHostGlibcUnsupportedError extends NephdevdHostUnsupportedError {
  constructor(target: string, glibc: string) {
    super(`No NephDev runtime supports ${target} with glibc ${glibc}.`)
  }
}

export async function resolveNephdevdRuntimeTarget(options: {
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  exec?: (command: string) => Promise<string>
}): Promise<NodeRuntimeTarget> {
  const facts = await resolveNephdevdDeploymentTargetFacts(options)
  const target = pinnedRuntimeTargetForHost(facts)
  if (!target) {
    const glibc = facts.glibc ? `${facts.glibc.major}.${facts.glibc.minor}` : 'unknown'
    throw new NephdevdHostGlibcUnsupportedError(facts.target, glibc)
  }
  return target
}
