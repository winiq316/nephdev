/** Files the standalone server and its `nephdev serve --supervise` parent exchange across a cutover. */
import { join } from 'node:path'
import type { NephdevdHealth } from '../nephdevd-distribution/nephdevd-health-types'

export const NEPHDEVD_REMOTE_DIRNAME = '.nephdev-remote'
export const NEPHDEVD_PENDING_ACTIVATION_FILENAME = 'nephdevd-pending-activation.json'
export const NEPHDEVD_UPDATE_NOTICE_FILENAME = 'nephdevd-update-notice.json'

/** Version-stable slot files; a newer tarball's full manifest is unknown to an older supervisor. */
export const NEPHDEVD_TARBALL_CORE_ARTIFACTS: readonly string[] = [
  'nephdevd.js',
  'nephdevd-server.js',
  'out/cli/index.js',
  'out/package.json',
  'daemon-entry.js',
  '.version',
  '.runtime-node'
]

/** Version-stable slot files for standalone Bun server tarballs (zero pinned Node). */
export const NEPHDEVD_STANDALONE_TARBALL_CORE_ARTIFACTS: readonly string[] = [
  'nephdevd',
  'bin/nephdev-terminal-host',
  'bin/nephdev-sidecar',
  'bin/journal-file-lock',
  'out/cli/index.js',
  'out/package.json',
  'daemon-entry.js',
  '.version',
  '.build-hash'
]

type NephdevdServerTarballIdentity = { appVersion: string; nephdevdVersion: string; target: string }

export type NephdevdServerTarballManifest =
  | (NephdevdServerTarballIdentity & { runtime: 'node'; nodeVersion: string })
  | (NephdevdServerTarballIdentity & { runtime: 'standalone-bun' })

export type NephdevdPendingActivationIntent = {
  schemaVersion: 1
  candidateVersion: string
  candidateAppVersion: string
  buildHash: string
  fromVersion: string
  requestedAt: string
  incumbentPid: number
}

/** Left by the supervisor for whichever server runs next, so a client waiting on `targetVersion` learns it failed. */
export type NephdevdUpdateFailureNotice = {
  schemaVersion: 1
  failurePhase: 'install'
  targetVersion: string
  message: string
  failedAt: string
}

export function nephdevdPendingActivationPath(userDataPath: string): string {
  return join(userDataPath, NEPHDEVD_REMOTE_DIRNAME, NEPHDEVD_PENDING_ACTIVATION_FILENAME)
}

export function nephdevdUpdateNoticePath(userDataPath: string): string {
  return join(userDataPath, NEPHDEVD_REMOTE_DIRNAME, NEPHDEVD_UPDATE_NOTICE_FILENAME)
}

/** Parses the tarball's `VERSION` file; null means it is not one this build understands. */
export function parseNephdevdServerTarballManifest(raw: string): NephdevdServerTarballManifest | null {
  const fields = new Map<string, string>()
  for (const line of raw.split(/\r?\n/u)) {
    const match = /^(\S+)\s+(\S.*)$/u.exec(line.trim())
    if (match) {
      // A repeated key is ambiguous about which build this is.
      if (fields.has(match[1])) {
        return null
      }
      fields.set(match[1], match[2].trim())
    }
  }
  const appVersion = fields.get('nephdev')
  const nephdevdVersion = fields.get('nephdevd')
  const target = fields.get('target')
  const nodeVersion = fields.get('node')
  const runtime = fields.get('runtime')
  if (!appVersion || !nephdevdVersion || !target) {
    return null
  }
  if (runtime === undefined && nodeVersion) {
    return { runtime: 'node', appVersion, nephdevdVersion, target, nodeVersion }
  }
  return runtime === 'standalone-bun' && nodeVersion === undefined
    ? { runtime, appVersion, nephdevdVersion, target }
    : null
}

function parseRecord(raw: string): Map<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? new Map(Object.entries(parsed))
      : null
  } catch {
    return null
  }
}

function text(fields: Map<string, unknown>, key: string, pattern = /\S/u): string | null {
  const value = fields.get(key)
  return typeof value === 'string' && pattern.test(value) ? value : null
}

export function parseNephdevdPendingActivationIntent(
  raw: string
): NephdevdPendingActivationIntent | null {
  const fields = parseRecord(raw)
  if (!fields || fields.get('schemaVersion') !== 1) {
    return null
  }
  const candidateVersion = text(fields, 'candidateVersion', /^\d+\.\d+\.\d+\+[a-f0-9]{12}$/u)
  const candidateAppVersion = text(fields, 'candidateAppVersion')
  const buildHash = text(fields, 'buildHash', /^[a-f0-9]{16}$/u)
  const fromVersion = text(fields, 'fromVersion')
  const requestedAt = text(fields, 'requestedAt')
  const incumbentPid = fields.get('incumbentPid')
  if (
    !candidateVersion ||
    !candidateAppVersion ||
    !buildHash ||
    !fromVersion ||
    !requestedAt ||
    typeof incumbentPid !== 'number' ||
    !Number.isSafeInteger(incumbentPid) ||
    incumbentPid <= 0
  ) {
    return null
  }
  return {
    schemaVersion: 1,
    candidateVersion,
    candidateAppVersion,
    buildHash,
    fromVersion,
    requestedAt,
    incumbentPid
  }
}

/** Set on a foreground server child whose supervisor holds its IPC channel: losing it stops the child. */
export const NEPHDEV_SERVE_SUPERVISOR_IPC_ENV = 'NEPHDEV_SERVE_SUPERVISOR_IPC'
/** Names the cutover a candidate belongs to; it serves nothing until that cutover commits. */
export const NEPHDEV_SERVE_CANDIDATE_TXN_ENV = 'NEPHDEV_SERVE_CANDIDATE_TXN'
export const NEPHDEVD_SUPERVISOR_IPC_VERSION = '1'
const SUPERVISOR_MESSAGE_TYPE = 'nephdev:serve-supervisor'

/** What this build's preflight declares about itself as an update candidate. */
export const NEPHDEVD_CANDIDATE_COMMIT_PROOF = {
  supervisorIpc: NEPHDEVD_SUPERVISOR_IPC_VERSION,
  heldIngress: true
} as const

/** False for a build that would serve, or take agent work, before its cutover commits. */
export function nephdevdCandidateAwaitsCommit(
  proof: { supervisorIpc: string; heldIngress: boolean } | undefined
): boolean {
  return proof?.supervisorIpc === NEPHDEVD_SUPERVISOR_IPC_VERSION && proof.heldIngress
}

/** What a bound candidate proves privately to its supervisor before any client can see it. */
export type NephdevdCandidateBound = {
  pid: number
  runtimeId: string
  boundEndpoint: string | null
  health: NephdevdHealth
}

/** `arm` lets the candidate take the profile, `bound` reports it, `commit` lets it serve. */
export type NephdevdSupervisorMessage = { type: typeof SUPERVISOR_MESSAGE_TYPE; txn: string } & (
  | { kind: 'arm' | 'commit' }
  | { kind: 'bound'; bound: NephdevdCandidateBound }
)

export function nephdevdSupervisorMessage(
  txn: string,
  body: { kind: 'arm' | 'commit' } | { kind: 'bound'; bound: NephdevdCandidateBound }
): NephdevdSupervisorMessage {
  return { type: SUPERVISOR_MESSAGE_TYPE, txn, ...body }
}

/** Null for anything not addressed to this cutover, so a stale or foreign message cannot advance it. */
export function parseNephdevdSupervisorMessage(
  value: unknown,
  txn: string
): NephdevdSupervisorMessage | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const fields = new Map<string, unknown>(Object.entries(value))
  if (fields.get('type') !== SUPERVISOR_MESSAGE_TYPE || fields.get('txn') !== txn) {
    return null
  }
  const kind = fields.get('kind')
  if (kind === 'arm' || kind === 'commit') {
    return nephdevdSupervisorMessage(txn, { kind })
  }
  const bound = fields.get('bound')
  if (kind !== 'bound' || typeof bound !== 'object' || bound === null) {
    return null
  }
  const {
    pid,
    runtimeId,
    boundEndpoint,
    health
  }: Partial<Record<keyof NephdevdCandidateBound, unknown>> = bound
  if (
    typeof pid !== 'number' ||
    typeof runtimeId !== 'string' ||
    (boundEndpoint !== null && typeof boundEndpoint !== 'string') ||
    typeof health !== 'object' ||
    health === null
  ) {
    return null
  }
  return nephdevdSupervisorMessage(txn, {
    kind: 'bound',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: evaluateNephdevdActivation validates every health field it trusts before a commit.
    bound: { pid, runtimeId, boundEndpoint, health: health as NephdevdHealth }
  })
}
