import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { nephdevdStandaloneExecutable } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-executable'
import {
  pinnedNodeRuntimeAsset,
  type NodeRuntimeTarget
} from '../../../shared/node-runtime/node-runtime-pin'
import { ensureRemoteNephdevdNodeRuntime } from './nephdevd-remote-node-runtime'
import { recordedRemoteNodeRuntimeProbeCommand } from './nephdevd-remote-node-runtime-recorded-probe'
import { cachedNephdevdSlotInstalled } from './nephdevd-remote-install-cached-probe'
import {
  execCommand,
  isSshCommandExitError,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import type { NephdevdHostTransport } from './nephdevd-host-transport'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { NEPHDEVD_INSTALL_MODEL, NEPHDEVD_STANDALONE_INSTALL_MODEL } from './remote-install-model'
import { acquireInstallLock, type InstallLockWait } from './remote-install-lock'
import { INSTALL_LOCK_FENCE_EXIT_CODE } from './remote-install-lock-holder-commands'
import { LOCAL_INSTALL_OWNER_PREFIX } from './remote-install-local-gate'
import type { InstallLockHolder } from './remote-install-lock-holder'
import { holdInstallLock } from './nephdevd-wsl-install-lock'
import { NEPHDEVD_FENCE_OWNER_FILENAME } from '../activation/nephdevd-activation-fence-scope'
import { forgetHeldNephdevdFence, rememberHeldNephdevdFence } from '../activation/nephdevd-held-fence-tokens'
import { exitedOwnLockProof } from '../activation/nephdevd-exited-own-lock'
import { nephdevdWindowsBaseDir } from './nephdevd-remote-windows-node'
import { uploadRemoteInstallDirectory, writeRemoteInstallFile } from './remote-install-transfers'
import {
  executablePermissionsCommand,
  sweepReusedLocalInstall,
  type NephdevdLocalInstallOptions
} from './nephdevd-install-artifacts'
import {
  fenceLocalInstall,
  publishLocalNephdevdInstall,
  referenceLocalNodeRuntime
} from './nephdevd-local-install'
import { combineInstallSignals } from './remote-install-transport'
import {
  abandonInstall,
  finalizeInstall,
  isRemoteInstallComplete
} from './remote-versioned-install'

export async function installNephdevdBundle(
  options: {
    conn: NephdevdHostTransport
    host: RemoteHostPlatform
    localNephdevdDir: string
    target: NodeRuntimeTarget
    /** Lazily acquire verified runtime bytes only if the host needs them. */
    nodeRuntimeArchive: () => Promise<string>
    /** Offline archive location named when downloads fail. */
    nodeRuntimeOfflineArchivePath?: string
    /** Per-source connect budget for the host's own download fallback. */
    nodeRuntimeHostConnectTimeoutSeconds?: number
    /** WSL opt-in: reuse a matching stat signature previously hashed to this pin. */
    recordedNodeRuntimeProbe?: boolean
    /** WSL opt-in: wait through to stale takeover instead of giving up at the step timeout. */
    localWslHost?: boolean
    /** Another holder keeps the install lock: called at each recheck, then with null once taken. */
    onInstallLockWait?: (wait: InstallLockWait | null) => void
    signal?: AbortSignal
  } & NephdevdLocalInstallOptions,
  fullVersion: string,
  remoteDir: string
): Promise<'uploaded' | 'reused'> {
  const cleanupConn = options.conn.cleanupTransport
  const operationSignal = combineInstallSignals(options.conn.operationSignal, options.signal)
  const isStandaloneSlot = await access(
    join(options.localNephdevdDir, nephdevdStandaloneExecutable(options.target))
  ).then(
    () => true,
    () => false
  )
  if (
    !cleanupConn &&
    !isStandaloneSlot &&
    options.recordedNodeRuntimeProbe &&
    !options.requiredArtifacts &&
    (await cachedNephdevdSlotInstalled(options, remoteDir))
  ) {
    return 'reused'
  }
  const localNodeDigest =
    cleanupConn && !isStandaloneSlot
      ? (options.expectedNodeSha256 ?? pinnedNodeRuntimeAsset(options.target).executableSha256)
      : undefined
  const ensureNode = () =>
    ensureRemoteNephdevdNodeRuntime({
      conn: options.conn,
      host: options.host,
      slotDir: remoteDir,
      target: options.target,
      archivePath: options.nodeRuntimeArchive,
      offlineArchivePath: options.nodeRuntimeOfflineArchivePath,
      hostConnectTimeoutSeconds: options.nodeRuntimeHostConnectTimeoutSeconds,
      bundledNodeExecutablePath: options.bundledNodeExecutablePath,
      expectedNodeSha256: options.expectedNodeSha256,
      expectedNodeVersion: options.expectedNodeVersion,
      signal: operationSignal,
      ...(options.recordedNodeRuntimeProbe && !options.expectedNodeSha256
        ? { posixProbeCommand: recordedRemoteNodeRuntimeProbeCommand }
        : {})
    })
  if (!isStandaloneSlot && !localNodeDigest) {
    // Existing Node slot bytes are unusable without their referenced runtime.
    await ensureNode()
  }
  const slotModel = isStandaloneSlot ? NEPHDEVD_STANDALONE_INSTALL_MODEL : NEPHDEVD_INSTALL_MODEL
  const requiredArtifacts = options.requiredArtifacts
  const installModel = requiredArtifacts
    ? { ...slotModel, requiredArtifacts: () => [...requiredArtifacts] }
    : {
        ...slotModel,
        requiredArtifacts: (host) => slotModel.requiredArtifacts(host, options.target)
      }
  if (
    !localNodeDigest &&
    (await isRemoteInstallComplete(options.conn, installModel, remoteDir, options.host, {
      signal: operationSignal
    }))
  ) {
    if (cleanupConn) {
      await sweepReusedLocalInstall(options.conn, options.host, remoteDir, operationSignal)
    }
    return 'reused'
  }
  // Persist the token so a relaunch can prove ownership of an interrupted upload lock.
  const token = `${cleanupConn ? LOCAL_INSTALL_OWNER_PREFIX : ''}${randomUUID()}`
  const owner = { fileName: NEPHDEVD_FENCE_OWNER_FILENAME, token }
  rememberHeldNephdevdFence(token)
  let waited = false
  const lockOptions = {
    signal: operationSignal,
    owner,
    // SFTP uploads and chmod leave no host workload after this client exits.
    exitedOwner: exitedOwnLockProof(options, {
      baseDir: nephdevdWindowsBaseDir(options.host, remoteDir),
      guardsStateMutation: false
    }),
    // SSH keeps its bounded wait: a slow live upload elsewhere never refreshes the lock's age.
    ...(options.localWslHost
      ? {
          probeExitedHolder: true,
          waitThroughStaleTakeover: true,
          onWait: (wait: InstallLockWait) => {
            waited = true
            options.onInstallLockWait?.(wait)
          }
        }
      : {})
  }
  // A lost remote acquisition reply can still leave a lock with our token.
  let preserveInstallLock = !cleanupConn
  let holder: InstallLockHolder | null = null
  let conn: NephdevdHostTransport = options.conn
  let signal = operationSignal
  let releaseGate: string | undefined
  let holderLost: AbortSignal | undefined
  let takenOver = false
  try {
    const localFence = cleanupConn
      ? await fenceLocalInstall(conn, options.host, remoteDir, owner, signal)
      : undefined
    await acquireInstallLock(conn, remoteDir, options.host, lockOptions)
    preserveInstallLock = false
    if (waited) {
      options.onInstallLockWait?.(null)
    }
    conn = localFence ?? conn
    const held = localFence ? null : await holdInstallLock(options, remoteDir, owner)
    if (held) {
      ;({ holder, conn, signal, releaseGate, holderLost } = held)
    }
    if (localNodeDigest) {
      await referenceLocalNodeRuntime({
        conn: options.conn,
        ownerConn: conn,
        host: options.host,
        slot: remoteDir,
        source: options.localNephdevdDir,
        target: options.target,
        sha256: localNodeDigest,
        requireSourceMarker: options.expectedNodeSha256 !== undefined,
        token,
        model: installModel,
        signal
      })
      await ensureNode()
    }
    // A sibling may have completed deployment while this client waited for the lock.
    if (
      await isRemoteInstallComplete(conn, installModel, remoteDir, options.host, {
        signal
      })
    ) {
      if (localFence) {
        await sweepReusedLocalInstall(options.conn, options.host, remoteDir, signal)
      }
      return 'reused'
    }
    if (localFence) {
      await publishLocalNephdevdInstall({
        conn,
        host: options.host,
        source: options.localNephdevdDir,
        slot: remoteDir,
        target: options.target,
        model: installModel,
        version: fullVersion,
        standalone: isStandaloneSlot,
        skipExecutableChmod: options.skipExecutableChmod,
        pinnedNodeSha256: localNodeDigest,
        signal
      })
      return 'uploaded'
    }
    await uploadRemoteInstallDirectory(conn, options.localNephdevdDir, remoteDir, options.host, {
      signal
    })
    if (options.host.os !== 'win32' && !options.skipExecutableChmod) {
      await execCommand(
        conn,
        executablePermissionsCommand(options.host, remoteDir, options.target, isStandaloneSlot),
        {
          wrapCommand: options.host.commandDialect !== 'powershell',
          signal
        }
      )
    }
    await writeRemoteInstallFile(
      conn,
      options.host,
      joinRemotePath(options.host, remoteDir, NEPHDEVD_INSTALL_MODEL.versionFilename),
      fullVersion,
      { signal }
    )
    await finalizeInstall(conn, remoteDir, options.host, { signal, releaseLock: false })
    return 'uploaded'
  } catch (error) {
    preserveInstallLock ||= isUnconfirmedSshCommandTermination(error)
    if (
      (releaseGate !== undefined || cleanupConn !== undefined) &&
      isSshCommandExitError(error) &&
      error.exitCode === INSTALL_LOCK_FENCE_EXIT_CODE
    ) {
      takenOver = true
      throw new NephdevdInstallTakenOverError(error)
    }
    // Transports replace an abort's reason with a generic cancel; name the real one, but keep a
    // more specific failure (such as the distro being terminated).
    if (
      holderLost?.aborted &&
      !options.signal?.aborted &&
      (error === holderLost.reason || (error instanceof Error && error.name === 'AbortError'))
    ) {
      throw new NephdevdInstallHolderLostError(error)
    }
    throw error
  } finally {
    try {
      if (takenOver) {
        // The lock is the successor's now; nothing of ours is left to remove.
        forgetHeldNephdevdFence(token)
      } else if (!preserveInstallLock) {
        // The gate waits on the holder's lock too, so release the holder first.
        holder?.release()
        // Retain ownership proof if interrupted cleanup cannot confirm lock removal.
        // Token-checked: a cleanup that runs after a takeover leaves the successor's lock alone.
        if (
          await abandonInstall(
            cleanupConn ?? options.conn,
            remoteDir,
            options.host,
            owner,
            releaseGate
          )
        ) {
          forgetHeldNephdevdFence(token)
        }
      }
    } finally {
      // A lock left behind is reclaimable once its last fenced command ends.
      holder?.release()
    }
  }
}

/** A fenced install command found another NephDev window now owns the install lock. */
export class NephdevdInstallTakenOverError extends Error {
  constructor(cause: unknown) {
    super(
      'Another NephDev window took over installing the NephDev server in this distro, so this window stopped its own install. Try connecting again.',
      { cause }
    )
    this.name = 'NephdevdInstallTakenOverError'
  }
}

/** The guest process holding this install's lock exited mid-install. */
export class NephdevdInstallHolderLostError extends Error {
  constructor(cause: unknown) {
    super(
      'NephDev lost track of its own install in this distro, so it stopped. Try connecting again.',
      { cause }
    )
    this.name = 'NephdevdInstallHolderLostError'
  }
}
