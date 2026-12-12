// Preferred ports may belong to other runtimes; tunnel to the active slot's published bound port.
import {
  getRuntimeSshAccess,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { ServeReadiness } from '../../server/serve-readiness'
import { managedNephdevdInstallDir } from './nephdevd-managed-runtime-context'
import { resolveNephdevdRemoteContext } from '../install/nephdevd-remote-context'
import {
  parseNephdevdReadinessWaitOutput,
  readNephdevdReadinessNowCommand
} from '../install/nephdevd-remote-readiness-wait'
import {
  execNephdevdRemote,
  type NephdevdRemoteExecTarget
} from '../install/nephdevd-remote-runtime-control'
import type { NephdevdHostTarget, NephdevdHostTransport } from '../install/nephdevd-host-transport'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'

export type NephdevdTunnelPortInput = {
  environment: KnownRuntimeEnvironment
  target: SshTarget
  connection: NephdevdHostTransport
}

export function nephdevdBoundPort(readiness: Pick<ServeReadiness, 'boundEndpoint'>): number | null {
  if (!readiness.boundEndpoint) {
    return null
  }
  try {
    const port = Number(new URL(readiness.boundEndpoint).port)
    return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null
  } catch {
    return null
  }
}

async function readManagedNephdevdSlotReadiness(
  target: NephdevdRemoteExecTarget & { remoteInstallDir: string }
): Promise<ServeReadiness | null> {
  const parsed = parseNephdevdReadinessWaitOutput(
    target.host,
    await execNephdevdRemote(
      target,
      readNephdevdReadinessNowCommand(target.host, target.remoteInstallDir)
    )
  )
  return parsed.state === 'ready' ? parsed.readiness : null
}

export async function readActiveManagedNephdevdReadiness(input: {
  target: NephdevdHostTarget
  connection: NephdevdHostTransport
}): Promise<ServeReadiness | null> {
  const context = await resolveNephdevdRemoteContext(input.target, input.connection)
  const active = context.activationRecord.active
  if (!active) {
    return null
  }
  return readManagedNephdevdSlotReadiness({
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    remoteInstallDir: managedNephdevdInstallDir(context, active)
  })
}

async function readActiveSlotBoundPort(input: NephdevdTunnelPortInput): Promise<number | null> {
  if (!input.environment.nephdevdDeployment) {
    return null
  }
  const readiness = await readActiveManagedNephdevdReadiness(input)
  return readiness ? nephdevdBoundPort(readiness) : null
}

export async function resolveManagedNephdevdTunnelPort(input: NephdevdTunnelPortInput): Promise<number> {
  const access = getRuntimeSshAccess(input.environment)
  if (!access) {
    throw new Error('Managed nephdevd environment is missing its SSH tunnel dependency.')
  }
  try {
    return (await readActiveSlotBoundPort(input)) ?? access.remotePort
  } catch (error) {
    // Post-forward identity validation still detects a wrong server when falling back.
    console.warn(
      '[ssh] Could not read the managed NephDev server port; trying the preferred one:',
      error
    )
    return access.remotePort
  }
}

/** Missing or unreadable published ports never justify moving an existing tunnel. */
export async function readManagedNephdevdPublishedPort(
  input: NephdevdTunnelPortInput
): Promise<number | null> {
  try {
    return await readActiveSlotBoundPort(input)
  } catch {
    return null
  }
}

/** The server key the active slot offers to new pairings; null when unpublished or unreadable. */
export async function readManagedNephdevdPublishedKey(
  input: NephdevdTunnelPortInput
): Promise<string | null> {
  if (!input.environment.nephdevdDeployment) {
    return null
  }
  try {
    const readiness = await readActiveManagedNephdevdReadiness(input)
    return readiness?.pairing.available
      ? (parsePairingCode(readiness.pairing.url)?.publicKeyB64 ?? null)
      : null
  } catch {
    return null
  }
}
