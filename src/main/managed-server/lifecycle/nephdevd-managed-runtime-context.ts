import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  isNephdevdUncountedTerminalsDeferral,
  NEPHDEVD_UPDATE_TERMINALS_RUNNING_CODE
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import {
  getNephdevdSshDeployment,
  type KnownRuntimeEnvironment,
  type NephdevdSshDeploymentLink
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { getManagedNephdevdFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-nephdevd-ssh-owner'
import type { ServeReadiness } from '../../server/serve-readiness'
import { computeLocalNephdevdBuildHash } from '../install/nephdevd-local-build-hash'

import type { NephdevdHostTarget } from '../install/nephdevd-host-transport'
import type { NephdevdActivationRecord } from '../activation/nephdevd-activation-record'
import {
  admitConfirmedIncumbent,
  admitNephdevdRecordForIntent,
  type NephdevdUpdateIntent
} from './nephdevd-managed-update-decision'
import {
  type NephdevdTerminalCensus,
  UNVERIFIABLE_NEPHDEVD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import { probeActiveNephdevdReadiness } from '../activation/nephdevd-active-readiness'
import { resolveNephdevdRemoteContext, type NephdevdRemoteContext } from '../install/nephdevd-remote-context'
import { NEPHDEVD_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../ssh/targets/ssh-target-registry'

const NEPHDEVD_BIND_HOST = '127.0.0.1'

// Pinned slots must fail on absent markers rather than silently use host Node.
const MANAGED_NEPHDEVD_LEGACY_NODE_PATH = ''

export function requireManagedNephdevdInfrastructure() {
  const targetStore = requireManagedNephdevdTargetStore()
  const connectionManager = getSshConnectionManager()
  if (!connectionManager) {
    throw new Error('SSH is unavailable on this client; this host’s NephDev server is unverifiable.')
  }
  return { connectionManager, targetStore, claims: targetStore.getNephdevdRuntimeClaims() }
}

export function requireManagedNephdevdTargetStore() {
  const targetStore = getSshTargetRegistryStore()
  if (!targetStore) {
    throw new Error('SSH target state is unavailable; this host’s NephDev server is unverifiable.')
  }
  return targetStore
}

export const WSL_HOST_SERVER_ACTION_MESSAGE =
  'NephDev runs this server in a WSL distro for you. To stop it, remove the WSL host in NephDev; to remove the host without contacting its distro, run `nephdev environment forget --environment <name> --yes`.'

export async function requireManagedNephdevdEnvironment(
  userDataPath: string,
  selector: string
): Promise<{ environment: KnownRuntimeEnvironment; deployment: NephdevdSshDeploymentLink }> {
  const environment = await resolveEnvironment(userDataPath, selector)
  const deployment = getNephdevdSshDeployment(environment)
  // #49180: a WSL host's server is stopped by removing the host, not by these SSH actions.
  if (environment.nephdevdDeployment?.kind === 'wsl') {
    throw new Error(WSL_HOST_SERVER_ACTION_MESSAGE)
  }
  if (!deployment || environment.connectionDependency !== 'ssh-tunnel') {
    throw new Error('This server is not managed through an nephdevd SSH deployment.')
  }
  return { environment, deployment }
}

export async function resolveLinkedNephdevdContext(
  environment: KnownRuntimeEnvironment,
  deployment: NephdevdSshDeploymentLink,
  signal?: AbortSignal
): Promise<NephdevdRemoteContext> {
  const { connectionManager, targetStore } = requireManagedNephdevdInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  if (
    !target ||
    target.generation !== deployment.sshTargetGeneration ||
    getManagedNephdevdFenceEnvironmentId(target) !== environment.id
  ) {
    throw new Error('The SSH registration for this host’s NephDev server is no longer valid.')
  }
  const connection = await connectionManager.connect(target)
  return resolveNephdevdRemoteContext(target, connection, signal)
}

export function managedNephdevdSlot(
  context: NephdevdRemoteContext<NephdevdHostTarget>,
  port: number,
  signal?: AbortSignal
) {
  return {
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    nodePath: MANAGED_NEPHDEVD_LEGACY_NODE_PATH,
    userDataDir: context.userDataDir,
    bindHost: NEPHDEVD_BIND_HOST,
    port,
    signal
  }
}

export function managedNephdevdInstallDir(
  context: NephdevdRemoteContext<NephdevdHostTarget>,
  version: string
): string {
  return computeRemoteInstallDir(
    NEPHDEVD_INSTALL_MODEL,
    context.remoteHome,
    version,
    context.host.pathFlavor
  )
}

/** Accept readiness only from the build this client holds. */
export function probeManagedNephdevdReadiness(
  context: NephdevdRemoteContext<NephdevdHostTarget>,
  localNephdevdDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<ServeReadiness> {
  return probeActiveNephdevdReadiness(
    {
      conn: context.connection,
      host: context.host,
      remoteInstallDir: managedNephdevdInstallDir(context, fullVersion),
      signal
    },
    { buildHash: computeLocalNephdevdBuildHash(localNephdevdDir), fullVersion }
  )
}

export function managedNephdevdDeployPolicy(
  context: Pick<NephdevdRemoteContext<NephdevdHostTarget>, 'activationRecord'>,
  appVersion: string,
  intent: NephdevdUpdateIntent,
  /** Update anyway's confirmed incumbent: a build activated since then is refused. */
  confirmed?: { incumbentVersion: string | null }
): {
  census: NephdevdTerminalCensus
  recountCensus: () => Promise<NephdevdTerminalCensus>
  releaseIncumbentAdmission: () => Promise<void>
  censusRecord: NephdevdActivationRecord
  admitRecord: (record: NephdevdActivationRecord, candidateVersion: string) => string | null
} {
  // Only the active daemon can count sessions; guessing zero risks restarting live terminals.
  const census: NephdevdTerminalCensus = context.activationRecord.active
    ? UNVERIFIABLE_NEPHDEVD_TERMINAL_CENSUS
    : { liveSessions: 0, startedSinceActivation: 0, daemonProtocolVersion: null }
  return {
    census,
    recountCensus: async () => census,
    releaseIncumbentAdmission: async () => {},
    censusRecord: context.activationRecord,
    // Only the fenced read can reject newer migrated state or rolled-back builds on this unlinked path.
    admitRecord: confirmed
      ? admitConfirmedIncumbent(
          admitNephdevdRecordForIntent(intent, appVersion),
          confirmed.incumbentVersion
        )
      : admitNephdevdRecordForIntent(intent, appVersion)
  }
}

// Force can override live terminal counts, and an answered uncounted census once the planner proves no daemon is running.
export function isForceableNephdevdDeferral(deferral: { code: string; forceable?: true }): boolean {
  return (
    deferral.code === NEPHDEVD_UPDATE_TERMINALS_RUNNING_CODE ||
    (deferral.forceable === true && isNephdevdUncountedTerminalsDeferral(deferral.code))
  )
}
