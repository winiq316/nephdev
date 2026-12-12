// Cheap install facts only: nothing here may import the archive, staging or updater graph.
import { access, constants, mkdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import {
  NEPHDEVD_REMOTE_DIRNAME,
  nephdevdPendingActivationPath,
  nephdevdUpdateNoticePath,
  parseNephdevdServerTarballManifest,
  type NephdevdPendingActivationIntent
} from '../../../shared/remote-runtime/serve-supervisor/nephdevd-supervised-update-handoff'
import type {
  RemoteServerUpdateInstallOptions,
  RemoteServerUpdateInstallResult,
  RemoteServerUpdaterSnapshot
} from '../../../shared/remote-runtime/host-catalog/remote-server-update'
import type { UpdateCheckOptions, UpdateStatus } from '../../../shared/updater/update-status-types'
import type { listLiveDaemonGenerations } from '../../daemon/launch/daemon-generation-liveness'
import {
  durableWriteTempPath,
  syncDirectory,
  writeFileDurableIfCurrent
} from '../../filesystem/durable-file-write'
import type { NephdevdShutdownTrigger } from '../host-lifecycle/nephdevd-lifecycle'
import type { downloadAndExtractNephdevdRelease } from './nephdevd-release-archive'
import type { LinuxServerArch, resolveNephdevdReleaseTarget } from './nephdevd-release-source'
import type {
  gcStandaloneNephdevdSlots,
  stageAndPreflightNephdevdRelease
} from './nephdevd-remote-updater-staging'
import { NEPHDEVD_ACTIVATION_FILENAME } from '../../managed-server/activation/nephdevd-activation-record'
import {
  NEPHDEVD_ACTIVATION_TRANSACTION_DIRNAME,
  NEPHDEVD_ACTIVATION_TRANSACTION_FILENAME
} from '../../managed-server/activation/nephdevd-activation-transaction'

export function asLinuxServerArch(platform: NodeJS.Platform, arch: string): LinuxServerArch | null {
  if (platform !== 'linux') {
    return null
  }
  return arch === 'x64' || arch === 'arm64' ? arch : null
}

/** The slot store may not exist yet; its nearest existing ancestor decides. */
export async function probeNephdevdRemoteStoreWritable(
  userDataPath: string,
  signal?: AbortSignal
): Promise<boolean> {
  let candidate = resolve(join(userDataPath, NEPHDEVD_REMOTE_DIRNAME))
  for (;;) {
    signal?.throwIfAborted()
    try {
      await access(candidate, constants.W_OK)
      return true
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      ) {
        return false
      }
      const parent = dirname(candidate)
      if (parent === candidate) {
        return false
      }
      candidate = parent
    }
  }
}

/** Base tarballs (`node-tarball`, `standalone-bun`) and `activated-slot` are eligible for supervised updates; `none` is not. */
export type StandaloneNephdevdInstallKind =
  | 'node-tarball'
  | 'activated-slot'
  | 'standalone-bun'
  | 'none'

export async function classifyStandaloneNephdevdInstall(
  installRoot: string,
  userDataPath: string
): Promise<StandaloneNephdevdInstallKind> {
  const parentDir = dirname(resolve(installRoot))
  try {
    const manifest = parseNephdevdServerTarballManifest(
      await readFile(join(parentDir, 'VERSION'), 'utf8')
    )
    if (manifest) {
      await stat(join(parentDir, 'bin', 'nephdev-ide'))
      return manifest.runtime === 'standalone-bun' ? 'standalone-bun' : 'node-tarball'
    }
  } catch {
    // Not a base tarball; it may be a slot this profile activated.
  }
  const remoteRoot = resolve(join(userDataPath, NEPHDEVD_REMOTE_DIRNAME))
  // The server resolves its own install root through links; the data root keeps its configured spelling.
  const real = (path: string): Promise<string> => realpath(path).catch(() => path)
  if ((await real(parentDir)) !== (await real(remoteRoot))) {
    return 'none'
  }
  // A first cutover boots the candidate before the activation record is committed.
  const markers = [
    join(remoteRoot, NEPHDEVD_ACTIVATION_FILENAME),
    join(remoteRoot, NEPHDEVD_ACTIVATION_TRANSACTION_DIRNAME, NEPHDEVD_ACTIVATION_TRANSACTION_FILENAME)
  ]
  for (const marker of markers) {
    if (await stat(marker).catch(() => null)) {
      return 'activated-slot'
    }
  }
  return 'none'
}

export type NephdevdRemoteUpdaterController = {
  getSnapshot: (runtimeId: string) => RemoteServerUpdaterSnapshot
  check: (runtimeId: string, options?: UpdateCheckOptions) => RemoteServerUpdaterSnapshot
  download: (runtimeId: string) => RemoteServerUpdaterSnapshot
  install: (
    runtimeId: string,
    options?: RemoteServerUpdateInstallOptions
  ) => Promise<RemoteServerUpdateInstallResult>
  close: () => Promise<void>
}

export function requireNephdevdUpdatePin(version: string | undefined): string {
  const pin = version?.trim()
  if (!pin) {
    throw new Error(
      'This server update must come from a desktop that holds the team update policy.'
    )
  }
  return pin
}

export type NephdevdRemoteUpdaterSetupOptions = {
  userDataPath: string
  installRoot: string
  arch: LinuxServerArch
  getShutdownTrigger: () => NephdevdShutdownTrigger | null
  getAppVersion?: () => string
  resolveRelease?: typeof resolveNephdevdReleaseTarget
  downloadRelease?: typeof downloadAndExtractNephdevdRelease
  stageRelease?: typeof stageAndPreflightNephdevdRelease
  gcUnpinnedSlots?: typeof gcStandaloneNephdevdSlots
  isSlotComplete?: (remoteDir: string) => Promise<boolean>
  collectTerminalCensus?: () => Promise<NephdevdTerminalCensus>
  listDaemonGenerations?: typeof listLiveDaemonGenerations
  writeIntent?: typeof writePendingNephdevdActivationIntent
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
  /** Lets the install reply leave before the stop begins. */
  shutdownDelayMs?: number
}

/**
 * The cheap launch facts an automatic update needs: Linux, a supervisor that performs cutovers,
 * and neither a managed slot nor an AppImage. Nothing heavier may load unless this passes.
 */
export function nephdevdRemoteUpdaterLaunchArch(launch: {
  platform: NodeJS.Platform
  arch: string
  supervisorOwned: boolean
  managed: boolean
  appImage: boolean
}): LinuxServerArch | null {
  return launch.supervisorOwned && !launch.managed && !launch.appImage
    ? asLinuxServerArch(launch.platform, launch.arch)
    : null
}

/** Startup entry. Loads the updater only for a launch and an install it can serve; every other launch pays two cheap checks at most. */
export async function configureNephdevdRemoteUpdaterForLaunch(
  launch: Parameters<typeof nephdevdRemoteUpdaterLaunchArch>[0],
  options: Pick<
    NephdevdRemoteUpdaterSetupOptions,
    'userDataPath' | 'installRoot' | 'getShutdownTrigger'
  >
): Promise<boolean> {
  const arch = nephdevdRemoteUpdaterLaunchArch(launch)
  if (!arch) {
    return false
  }
  const kind = await classifyStandaloneNephdevdInstall(options.installRoot, options.userDataPath)
  if (
    (kind !== 'node-tarball' && kind !== 'activated-slot') ||
    !(await probeNephdevdRemoteStoreWritable(options.userDataPath))
  ) {
    return false
  }
  const { configureNephdevdRemoteUpdater } = await import('./nephdevd-remote-updater')
  await configureNephdevdRemoteUpdater({ ...options, arch })
  return true
}

export function defaultNephdevdAppVersion(): string {
  return process.env.NEPHDEV_APP_VERSION ?? process.env.NEPHDEV_VERSION ?? '0.0.0-nephdevd'
}

/** Read once at startup: the supervisor's note that the last install failed, for the client still waiting on it. */
export async function readInitialNephdevdUpdateStatus(userDataPath: string): Promise<UpdateStatus> {
  try {
    const notice: unknown = JSON.parse(await readFile(nephdevdUpdateNoticePath(userDataPath), 'utf8'))
    if (
      typeof notice === 'object' &&
      notice !== null &&
      'targetVersion' in notice &&
      typeof notice.targetVersion === 'string' &&
      'message' in notice &&
      typeof notice.message === 'string'
    ) {
      return {
        state: 'error',
        failurePhase: 'install',
        version: notice.targetVersion,
        message: notice.message,
        retryable: true
      }
    }
  } catch {
    // No readable notice: nothing failed that a client is waiting on.
  }
  return { state: 'idle' }
}

/** Durable before the reply: the supervisor acts on this file once this server has stopped. */
export async function writePendingNephdevdActivationIntent(
  userDataPath: string,
  intent: NephdevdPendingActivationIntent,
  /** A stop that lands before this resolves must leave no request: the supervisor would restart into the update. */
  signal?: Pick<AbortSignal, 'aborted' | 'throwIfAborted'>
): Promise<void> {
  const target = nephdevdPendingActivationPath(userDataPath)
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  const published = await writeFileDurableIfCurrent(
    durableWriteTempPath(target),
    target,
    `${JSON.stringify(intent, null, 2)}\n`,
    () => !signal?.aborted,
    0o600
  )
  // The stop can land after the publish check answered, or during the rename. The request is only
  // read once this server has exited, and the exit waits for this, so withdrawing it here is in time.
  if (published && signal?.aborted) {
    await rm(target, { force: true })
    await syncDirectory(dirname(target))
  }
  signal?.throwIfAborted()
}
