import { readFile, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { errorMessage } from '../../../shared/errors/error-message'
import { NEPHDEVD_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import {
  NEPHDEVD_REMOTE_DIRNAME,
  NEPHDEVD_STANDALONE_TARBALL_CORE_ARTIFACTS,
  NEPHDEVD_TARBALL_CORE_ARTIFACTS,
  nephdevdCandidateAwaitsCommit,
  nephdevdPendingActivationPath,
  parseNephdevdPendingActivationIntent
} from '../../../shared/remote-runtime/serve-supervisor/nephdevd-supervised-update-handoff'
import { canonicalPath } from '../../filesystem/nearest-existing-realpath'
import { daemonRuntimeDirFor } from '../../daemon/endpoint/publication/daemon-runtime-dir'
import { listLiveDaemonGenerations } from '../../daemon/launch/daemon-generation-liveness'
import { readNephdevdActivationRecordStrict } from '../../managed-server/activation/nephdevd-activation-record-store'
import type { NephdevdDaemonProtocolFacts } from '../../managed-server/activation/nephdevd-daemon-protocol-crossing'
import type { NephdevdHostTransport } from '../../managed-server/install/nephdevd-host-transport'
import { createLocalNephdevdHostTransport } from '../../managed-server/install/nephdevd-local-host-transport'
import { readRemoteNephdevdBuildHash } from '../../managed-server/install/nephdevd-remote-build-hash'
import { gcOldNephdevdVersions } from '../../managed-server/install/nephdevd-remote-gc'
import { installNephdevdBundle } from '../../managed-server/install/nephdevd-remote-install'
import { preflightInstalledNephdevd } from '../../managed-server/install/nephdevd-remote-preflight'
import {
  NEPHDEVD_INSTALL_MODEL,
  remoteInstallVersionDirRegex
} from '../../managed-server/install/remote-install-model'
import { gcRemoteNodeRuntimeStore } from '../../managed-server/install/remote-node-runtime-store-gc'
import { computeRemoteInstallDir } from '../../managed-server/install/remote-versioned-install'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { downloadAndExtractNephdevdRelease } from './nephdevd-release-archive'
import type { LinuxServerArch, NephdevdReleaseTarget } from './nephdevd-release-source'
import { probeNephdevdRemoteStoreWritable } from './nephdevd-remote-updater-eligibility'
import { assertNephdevdTerminalRestartSafe } from './nephdevd-terminal-restart-safety'

export type StagedNephdevdCandidate = {
  fullVersion: string
  appVersion: string
  buildHash: string
  remoteDir: string
  daemonProtocol: NephdevdDaemonProtocolFacts | null
  liveDaemonProtocols?: readonly number[] | null
}

/** Every work command must observe the cancel, including on a transport the caller built without it. */
function cancellableTransport(
  conn: NephdevdHostTransport | undefined,
  signal: AbortSignal | undefined
): NephdevdHostTransport {
  if (!conn) {
    return createLocalNephdevdHostTransport({ signal })
  }
  return signal && conn.operationSignal !== signal
    ? (conn.withOperationSignal?.(signal) ?? conn)
    : conn
}

type SlotOwner = { version: string } | 'unknown' | 'outside'

/** The slot a path lives in; `unknown` is under the slot store but in no slot, `outside` is elsewhere. */
async function slotVersionOwning(path: string, remoteRoot: string): Promise<SlotOwner> {
  const below = relative(remoteRoot, await canonicalPath(path))
  if (below === '' || below === '..' || below.startsWith(`..${sep}`) || isAbsolute(below)) {
    return below === '' ? 'unknown' : 'outside'
  }
  const version = remoteInstallVersionDirRegex(NEPHDEVD_INSTALL_MODEL).exec(below.split(sep)[0])?.[1]
  return version ? { version } : 'unknown'
}

async function readSlotRuntimePins(
  userDataPath: string,
  versions: readonly string[],
  signal: AbortSignal | undefined
): Promise<string[]> {
  const pins = new Set<string>()
  for (const version of versions) {
    // A cancelled collection reads no further slot.
    signal?.throwIfAborted()
    const slotDir = computeRemoteInstallDir(NEPHDEVD_INSTALL_MODEL, userDataPath, version, 'posix')
    const sha = await readFile(join(slotDir, NEPHDEVD_NODE_RUNTIME_MARKER_FILENAME), 'utf8').catch(
      () => ''
    )
    // A missing slot or marker adds no pin; the store keeps any runtime a slot still references.
    if (/^[a-f0-9]{64}$/.test(sha.trim())) {
      pins.add(sha.trim())
    }
  }
  return [...pins]
}

/** The install an accepted request is about to cut over to; null when none is pending. */
async function readPendingCandidateVersion(userDataPath: string): Promise<string | null> {
  const raw = await readFile(nephdevdPendingActivationPath(userDataPath), 'utf8').catch(
    (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : Promise.reject(error))
  )
  return raw === null ? null : (parseNephdevdPendingActivationIntent(raw)?.candidateVersion ?? null)
}

export type StandaloneNephdevdGcResult =
  | { state: 'collected' }
  /** Nothing was removed because something live could not be tied to a slot. */
  | { state: 'blocked'; reason: string }

/** The one collector for a standalone profile's slots and runtimes, for staging and after a cutover settles. */
export async function gcStandaloneNephdevdSlots(options: {
  userDataPath: string
  host: RemoteHostPlatform
  /** The serving build's root: a slot, or the base package's nephdevd directory. */
  installRoot: string
  /** Slots no record names yet, such as a staged candidate. */
  keepSlotDirs?: readonly string[]
  /** Cancels the collection; lock and claim release still complete. */
  signal?: AbortSignal
  conn?: NephdevdHostTransport
  listDaemonGenerations?: typeof listLiveDaemonGenerations
}): Promise<StandaloneNephdevdGcResult> {
  const { userDataPath, host, signal } = options
  signal?.throwIfAborted()
  const conn = cancellableTransport(options.conn, signal)
  const remoteRoot = await canonicalPath(join(userDataPath, NEPHDEVD_REMOTE_DIRNAME))
  const listGenerations = options.listDaemonGenerations ?? listLiveDaemonGenerations
  const blocked = (reason: string): StandaloneNephdevdGcResult => ({ state: 'blocked', reason })
  const generations = await listGenerations(daemonRuntimeDirFor(userDataPath), signal)
  if (!generations) {
    return blocked('a terminal daemon generation could not be identified or proven stopped')
  }
  const pinnedVersions = new Set<string>()
  for (const generation of generations) {
    signal?.throwIfAborted()
    // A daemon keeps running the bundle it started from, long after that slot stops being active or previous.
    const owner = generation.entryPath
      ? await slotVersionOwning(generation.entryPath, remoteRoot)
      : 'unknown'
    if (owner === 'unknown') {
      return blocked(
        `live terminal daemon v${generation.protocolVersion} runs from an unidentified bundle`
      )
    }
    if (owner !== 'outside') {
      pinnedVersions.add(owner.version)
    }
  }
  for (const dir of [options.installRoot, ...(options.keepSlotDirs ?? [])]) {
    signal?.throwIfAborted()
    const owner = await slotVersionOwning(dir, remoteRoot)
    if (owner !== 'unknown' && owner !== 'outside') {
      pinnedVersions.add(owner.version)
    }
  }
  signal?.throwIfAborted()
  let record
  try {
    record = await readNephdevdActivationRecordStrict({ conn, host, remoteHome: userDataPath, signal })
    signal?.throwIfAborted()
    const pending = await readPendingCandidateVersion(userDataPath)
    if (pending) {
      pinnedVersions.add(pending)
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    signal?.throwIfAborted()
    return { state: 'blocked', reason: errorMessage(error) }
  }
  for (const version of [record.active, record.previous]) {
    if (version) {
      pinnedVersions.add(version)
    }
  }
  const extraPinnedVersions = [...pinnedVersions]
  const nodeRuntimePins = await readSlotRuntimePins(userDataPath, extraPinnedVersions, signal)
  await gcOldNephdevdVersions({
    conn,
    host,
    remoteHome: userDataPath,
    currentDirAbsPath: options.installRoot,
    record,
    extraPinnedVersions,
    nodeRuntimePins,
    removeIncomplete: true,
    signal
  })
  // With no slot left to name a runtime, the store still sweeps what nothing references.
  if (nodeRuntimePins.length === 0) {
    await gcRemoteNodeRuntimeStore(conn, host, userDataPath, { currentPins: [], signal })
  }
  signal?.throwIfAborted()
  return { state: 'collected' }
}

export async function stageAndPreflightNephdevdRelease(options: {
  userDataPath: string
  installRoot: string
  arch: LinuxServerArch
  host: RemoteHostPlatform
  release: NephdevdReleaseTarget
  /** Cancels download, install, preflight and cleanup work; owned locks are still released. */
  signal?: AbortSignal
  downloadRelease?: typeof downloadAndExtractNephdevdRelease
  conn?: NephdevdHostTransport
  installBundle?: typeof installNephdevdBundle
  preflight?: typeof preflightInstalledNephdevd
  readBuildHash?: typeof readRemoteNephdevdBuildHash
  collectTerminalCensus?: () => Promise<NephdevdTerminalCensus>
  gcUnpinnedSlots?: typeof gcStandaloneNephdevdSlots
  onPercent: (percent: number) => void
}): Promise<StagedNephdevdCandidate> {
  const { signal } = options
  if (!(await probeNephdevdRemoteStoreWritable(options.userDataPath, signal))) {
    throw new Error('Update storage directory is not writable.')
  }
  const serverTarget = options.arch === 'arm64' ? 'linux-arm64-glibc' : 'linux-x64-glibc'
  const downloadRelease = options.downloadRelease ?? downloadAndExtractNephdevdRelease
  const installBundle = options.installBundle ?? installNephdevdBundle
  const preflightSlot = options.preflight ?? preflightInstalledNephdevd
  const readBuildHash = options.readBuildHash ?? readRemoteNephdevdBuildHash
  const gcSlots = options.gcUnpinnedSlots ?? gcStandaloneNephdevdSlots
  const conn = cancellableTransport(options.conn, signal)
  let stagingDir: string | null = null
  let installedSlotDir: string | null = null

  try {
    const extracted = await downloadRelease({
      userDataPath: options.userDataPath,
      release: options.release,
      signal,
      onProgress: (percent) => options.onPercent(Math.min(90, percent))
    })
    stagingDir = extracted.stagingDir
    if (compareAppVersions(extracted.appVersion, options.release.version) !== 0) {
      throw new Error(
        `Downloaded archive version (${extracted.appVersion}) does not match requested release (${options.release.version}).`
      )
    }
    options.onPercent(92)
    const remoteDir = computeRemoteInstallDir(
      NEPHDEVD_INSTALL_MODEL,
      options.userDataPath,
      extracted.fullVersion,
      'posix'
    )
    installedSlotDir = remoteDir
    const isStandalone = extracted.runtime === 'standalone-bun'
    await installBundle(
      {
        conn,
        host: options.host,
        localNephdevdDir: extracted.nephdevdDir,
        target: serverTarget,
        nodeRuntimeArchive: () => Promise.reject(new Error('Bundled Node runtime required.')),
        ...(isStandalone
          ? { requiredArtifacts: NEPHDEVD_STANDALONE_TARBALL_CORE_ARTIFACTS }
          : {
              bundledNodeExecutablePath: extracted.bundledNodeExecutablePath,
              expectedNodeSha256: extracted.nodeSha256,
              expectedNodeVersion: extracted.nodeVersion,
              requiredArtifacts: NEPHDEVD_TARBALL_CORE_ARTIFACTS
            }),
        skipExecutableChmod: true,
        signal
      },
      extracted.fullVersion,
      remoteDir
    )
    options.onPercent(96)
    const preflight = await preflightSlot({
      conn,
      host: options.host,
      remoteInstallDir: remoteDir,
      probeDaemonsUnder: options.userDataPath,
      fullVersion: extracted.fullVersion,
      expectedRuntimeIdentity: isStandalone
        ? { runtime: 'bun', runtimeVersion: '*' }
        : { runtime: 'node', runtimeVersion: extracted.nodeVersion },
      recordStartupQualification: true,
      signal
    })
    // Refused here, while the incumbent still serves: this build would not wait for the cutover's commit.
    if (!nephdevdCandidateAwaitsCommit(preflight.candidateCommit)) {
      throw new Error(
        `Update ${options.release.version} cannot be applied automatically because that release does not support supervised updates. Update this server manually.`
      )
    }
    const candidateDaemonProtocol = preflight.daemonProtocol ?? null
    await assertNephdevdTerminalRestartSafe({
      targetVersion: options.release.version,
      candidateDaemonProtocol,
      hostDaemonProtocols: preflight.liveDaemonProtocols,
      collectTerminalCensus: options.collectTerminalCensus,
      signal
    })
    const buildHash = await readBuildHash({ conn, host: options.host, signal }, remoteDir)
    signal?.throwIfAborted()
    return {
      fullVersion: extracted.fullVersion,
      appVersion: extracted.appVersion,
      buildHash,
      remoteDir,
      daemonProtocol: candidateDaemonProtocol,
      liveDaemonProtocols: preflight.liveDaemonProtocols
    }
  } catch (error) {
    if (installedSlotDir) {
      // The refused slot is unpinned here; a cancelled pass does nothing and a later one collects it.
      await gcSlots({
        userDataPath: options.userDataPath,
        host: options.host,
        installRoot: options.installRoot,
        conn,
        signal
      }).catch(() => undefined)
    }
    throw error
  } finally {
    if (stagingDir) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
