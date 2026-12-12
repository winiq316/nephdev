/** Chooses what a supervised standalone server boots. A committed slot never falls through to the base tarball unproven. */
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../../shared/app-lifecycle/identity/app-version'
import type { ServeRuntimeSelection } from '../../../../shared/remote-runtime/serve-supervisor/nephdevd-local-serve-selection'
import {
  NEPHDEVD_STANDALONE_TARBALL_CORE_ARTIFACTS,
  NEPHDEVD_TARBALL_CORE_ARTIFACTS,
  parseNephdevdServerTarballManifest,
  type NephdevdServerTarballManifest
} from '../../../../shared/remote-runtime/serve-supervisor/nephdevd-supervised-update-handoff'
import type { NephdevdActivationRecord } from '../../../../main/managed-server/activation/nephdevd-activation-record'
import type { NephdevdHostTransport } from '../../../../main/managed-server/install/nephdevd-host-transport'
import {
  computeRemoteInstallDir,
  createLocalNephdevdHostTransport,
  getRemoteHostPlatform,
  isRemoteInstallComplete,
  NEPHDEVD_INSTALL_MODEL,
  readNephdevdActivationRecordStrict,
  readRemoteNephdevdBuildHash,
  recoverInterruptedNephdevdActivation,
  rollBackUnchangedNephdevdActivation
} from '../../../../main/managed-server/nephdevd-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { errorMessage } from '../../../../shared/errors/error-message'
import { isFile, resolveNephdevdSlotRuntime } from './serve-nephdevd-pinned-runtime'
import {
  rememberSupervisorFenceTokens,
  supervisedNephdevdRecoveryOptions,
  supervisedNephdevdSlotOptions
} from './serve-nephdevd-recovery-options'

export type ResolvedActiveNephdevdSlot = Extract<ServeRuntimeSelection, { kind: 'nephdevd' }> & {
  slotDir: string
  nodeSha256: string | null
  appVersion: string
}

export type SupervisedNephdevdBootBlocked = {
  kind: 'blocked'
  code: string
  /** The slot the record names as active, when one could be read. */
  slot: string | null
  /** Another run or a later attempt may clear it; otherwise an operator must. */
  retry: boolean
  diagnostic: string
}

export type SupervisedNephdevdBoot =
  | {
      kind: 'base'
      reason:
        | 'not-node-tarball'
        | 'standalone-bun'
        | 'no-active-slot'
        | 'newer-base'
        | 'rolled-back'
    }
  | { kind: 'active'; slot: ResolvedActiveNephdevdSlot }
  | SupervisedNephdevdBootBlocked

type BootOptions = {
  appRoot: string
  userDataPath: string
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  log?: (line: string) => void
}

export async function readBaseTarballManifest(
  appRoot: string
): Promise<NephdevdServerTarballManifest | null> {
  try {
    const [raw] = await Promise.all([
      readFile(join(appRoot, 'VERSION'), 'utf8'),
      stat(join(appRoot, 'bin', 'nephdev-ide'))
    ])
    return parseNephdevdServerTarballManifest(raw)
  } catch {
    return null
  }
}

/** Null names what is missing through `onMissing`; a slot is usable only with its executable runtime. */
async function resolveSlot(
  options: BootOptions,
  version: string,
  appVersion: string,
  onMissing: (what: string) => void
): Promise<ResolvedActiveNephdevdSlot | null> {
  const slotDir = computeRemoteInstallDir(NEPHDEVD_INSTALL_MODEL, options.userDataPath, version)
  const resolved = await resolveNephdevdSlotRuntime(options, slotDir)
  if (!resolved) {
    onMissing('its runtime executable')
    return null
  }
  const required = resolved.isStandalone
    ? NEPHDEVD_STANDALONE_TARBALL_CORE_ARTIFACTS
    : NEPHDEVD_TARBALL_CORE_ARTIFACTS
  const complete = await isRemoteInstallComplete(
    options.conn,
    { ...NEPHDEVD_INSTALL_MODEL, requiredArtifacts: () => [...required] },
    slotDir,
    options.host
  )
  if (!complete) {
    onMissing('a required slot file')
    return null
  }
  return {
    kind: 'nephdevd',
    runtime: resolved.runtime,
    entry: resolved.entry,
    version,
    slotDir,
    nodeSha256: resolved.nodeSha256,
    appVersion
  }
}

/** Reconciles a journal or fence before anything reads the record; only an undo to the base hashes it. */
async function recoverInterruptedActivation(
  options: BootOptions,
  base: NephdevdServerTarballManifest
): Promise<SupervisedNephdevdBootBlocked | null> {
  const baseDir = join(options.appRoot, 'nephdevd')
  const recovery = await recoverInterruptedNephdevdActivation({
    ...supervisedNephdevdRecoveryOptions(options),
    fallbackIncumbent: async () => ({
      version: base.nephdevdVersion,
      remoteDir: baseDir,
      buildHash: await readRemoteNephdevdBuildHash(options, baseDir)
    })
  })
  if (recovery.outcome === 'none') {
    return null
  }
  if (recovery.outcome === 'recovered') {
    options.log?.(
      `[serve] Reconciled an interrupted server update (${recovery.resolution}, active ${recovery.activeVersion ?? 'base tarball'}).`
    )
    return null
  }
  return {
    kind: 'blocked',
    code: recovery.code,
    slot: null,
    retry: recovery.outcome === 'pending',
    diagnostic: `An interrupted server update is not reconciled (${recovery.code}): ${recovery.reason}`
  }
}

async function rollBackUnusableSlot(
  options: BootOptions,
  base: NephdevdServerTarballManifest,
  record: NephdevdActivationRecord,
  missing: string
): Promise<SupervisedNephdevdBoot> {
  const active = record.active ?? ''
  let predecessor: ResolvedActiveNephdevdSlot | null = null
  const result = await rollBackUnchangedNephdevdActivation(supervisedNephdevdSlotOptions(options), {
    activeVersion: active,
    provePredecessor: async (current) => {
      if (current.previous) {
        let lacks = ''
        predecessor = await resolveSlot(
          options,
          current.previous,
          current.previousAppVersion ?? base.appVersion,
          (what) => (lacks = what)
        )
        return predecessor
          ? { runtimeDir: predecessor.slotDir }
          : { refusal: `The previous slot ${current.previous} is missing ${lacks}.` }
      }
      const baseDir = join(options.appRoot, 'nephdevd')
      const recorded = current.previousBase
      if (!recorded) {
        return { refusal: 'The record does not identify the base build this update replaced.' }
      }
      if (
        recorded.nephdevdVersion !== base.nephdevdVersion ||
        recorded.buildHash !== (await readRemoteNephdevdBuildHash(options, baseDir))
      ) {
        return {
          refusal: `The base tarball is no longer the ${recorded.nephdevdVersion} build this update replaced.`
        }
      }
      // The launcher hash proves identity, not that the build can still run.
      const baseArtifacts =
        base.runtime === 'standalone-bun'
          ? NEPHDEVD_STANDALONE_TARBALL_CORE_ARTIFACTS
          : NEPHDEVD_TARBALL_CORE_ARTIFACTS
      const present = await Promise.all([
        ...baseArtifacts.map((artifact) => isFile(join(baseDir, artifact))),
        resolveNephdevdSlotRuntime(options, baseDir).then((runtime) => runtime !== null)
      ])
      return present.every(Boolean)
        ? { runtimeDir: baseDir }
        : { refusal: 'The base tarball is missing a file or the runtime it needs to run.' }
    }
  })
  if (result.outcome === 'refused') {
    return {
      kind: 'blocked',
      code: result.code,
      slot: active,
      retry: result.retry,
      diagnostic:
        `Active server slot ${active} is missing ${missing} and was not rolled back ` +
        `(${result.code}): ${result.reason} The activation record` +
        `${record.snapshot ? ` and snapshot ${record.snapshot.dirName}` : ''} were left unchanged.`
    }
  }
  options.log?.(
    `[serve] Active server slot ${active} is missing ${missing}; profile state is unchanged, so rolled back to ${result.record.active ?? 'the base tarball'}.`
  )
  return predecessor
    ? { kind: 'active', slot: predecessor }
    : { kind: 'base', reason: 'rolled-back' }
}

export async function selectSupervisedNephdevdBoot(
  options: BootOptions
): Promise<SupervisedNephdevdBoot> {
  rememberSupervisorFenceTokens(options.userDataPath)
  const base = await readBaseTarballManifest(options.appRoot)
  if (!base) {
    return { kind: 'base', reason: 'not-node-tarball' }
  }
  let record: NephdevdActivationRecord
  const target = { conn: options.conn, host: options.host, remoteHome: options.userDataPath }
  try {
    // Checked first: recovery reads the record leniently and may commit over damage.
    await readNephdevdActivationRecordStrict(target)
    const interrupted = await recoverInterruptedActivation(options, base)
    if (interrupted) {
      return interrupted
    }
    record = await readNephdevdActivationRecordStrict(target)
  } catch (error) {
    return {
      kind: 'blocked',
      code: 'nephdevd_boot_record_unreadable',
      slot: null,
      retry: false,
      diagnostic:
        `The server's activation state could not be read, so nothing was started and no slot was chosen: ${errorMessage(error)} ` +
        'The record, slots and snapshots were left unchanged; repair or remove the record to recover.'
    }
  }
  if (!record.active) {
    return { kind: 'base', reason: 'no-active-slot' }
  }
  const activeApp = record.activeAppVersion
  // Only a provably newer manual tarball outranks a committed slot.
  if (
    activeApp &&
    isValidAppVersion(activeApp) &&
    isValidAppVersion(base.appVersion) &&
    compareAppVersions(activeApp, base.appVersion) < 0
  ) {
    options.log?.(
      `[serve] Base tarball ${base.appVersion} is newer than active slot ${activeApp}; booting the base tarball.`
    )
    return { kind: 'base', reason: 'newer-base' }
  }
  let missing = ''
  const slot = await resolveSlot(
    options,
    record.active,
    activeApp ?? base.appVersion,
    (what) => (missing = what)
  )
  return slot ? { kind: 'active', slot } : rollBackUnusableSlot(options, base, record, missing)
}

/** Updates are supervised on Linux x64/arm64 only; everything else boots as it always has. */
export function selectThisSupervisedNephdevdBoot(
  appRoot: string,
  userDataPath: string,
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`)
): Promise<SupervisedNephdevdBoot> {
  if (process.platform !== 'linux' || (process.arch !== 'x64' && process.arch !== 'arm64')) {
    return Promise.resolve({ kind: 'base', reason: 'not-node-tarball' })
  }
  return selectSupervisedNephdevdBoot({
    appRoot,
    userDataPath,
    conn: createLocalNephdevdHostTransport(),
    host: getRemoteHostPlatform(`linux-${process.arch}`),
    log
  })
}
