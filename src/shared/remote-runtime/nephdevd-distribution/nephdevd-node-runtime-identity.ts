import { NODE_RUNTIME_PIN } from '../../node-runtime/node-runtime-pin'
import type { NephdevdPreflightRuntimeIdentity } from './nephdevd-profile-preflight'

/** What a Node slot's candidate must report: the pinned runtime, never a host Node. */
export const NEPHDEVD_NODE_RUNTIME_IDENTITY: NephdevdPreflightRuntimeIdentity = {
  runtime: 'node',
  runtimeVersion: NODE_RUNTIME_PIN.version
}
