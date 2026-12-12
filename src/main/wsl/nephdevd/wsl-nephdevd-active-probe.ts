/**
 * WSL reads an active slot's liveness, readiness and pid in one guest command; SSH keeps
 * `probeActiveNephdevdReadiness`'s separate reads. The answers are judged exactly as those are.
 */
import type { NephdevdHostTarget } from '../../managed-server/install/nephdevd-host-transport'
import type { NephdevdRemoteContext } from '../../managed-server/install/nephdevd-remote-context'
import { nephdevdLivenessProbeCommand } from '../../managed-server/install/nephdevd-remote-launch'
import { readNephdevdReadinessNowCommand } from '../../managed-server/install/nephdevd-remote-readiness-wait'
import { execNephdevdRemote } from '../../managed-server/install/nephdevd-remote-runtime-control'
import { NEPHDEVD_PID_FILENAME } from '../../managed-server/install/nephdevd-remote-host-support'
import { managedNephdevdInstallDir } from '../../managed-server/lifecycle/nephdevd-managed-runtime-context'
import {
  activeNephdevdReadinessFromOutput,
  assertActiveNephdevdLive,
  NephdevdActiveReadinessError
} from '../../managed-server/activation/nephdevd-active-readiness'
import { computeLocalNephdevdBuildHash } from '../../managed-server/install/nephdevd-local-build-hash'
import type { ServeReadiness } from '../../server/serve-readiness'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { NEPHDEVD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/nephdevd-server-launch-env'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

const SECTION_END = '__NEPHDEV_WSL_ACTIVE_PROBE_END__'
const WSL_HOST_LAUNCH = '__NEPHDEV_WSL_HOST_LAUNCH__'
const OTHER_LAUNCH = '__NEPHDEV_OTHER_LAUNCH__'

/**
 * How the serving nephdevd was started: by a WSL host (it carries the marker), some other way
 * (usually an SSH host pointed at the distro, #43632), or unknown when its environment is unreadable.
 */
export type WslNephdevdLaunchMode = 'wsl-host' | 'other' | 'unknown'

type WslContext = NephdevdRemoteContext<NephdevdHostTarget>

function pidFile(context: WslContext, fullVersion: string): string {
  return quotePosixShell(
    joinRemotePath(context.host, managedNephdevdInstallDir(context, fullVersion), NEPHDEVD_PID_FILENAME)
  )
}

function pidCommand(context: WslContext, fullVersion: string): string {
  return `cat ${pidFile(context, fullVersion)} 2>/dev/null || true`
}

/**
 * The readiness file says nothing of the launch, so read the process's own environment. An
 * unreadable or empty one (another user's process, a kernel thread) prints nothing: unknown.
 */
function launchModeCommand(context: WslContext, fullVersion: string): string {
  return (
    `nephdevd_lp=$(cat ${pidFile(context, fullVersion)} 2>/dev/null); case "$nephdevd_lp" in "" | *[!0-9]*) ;; ` +
    `*) nephdevd_le=$(tr '\\0' '\\n' 2>/dev/null < "/proc/$nephdevd_lp/environ"); ` +
    `if [ -n "$nephdevd_le" ]; then if printf '%s\\n' "$nephdevd_le" | ` +
    `grep -qx ${quotePosixShell(`${NEPHDEVD_WSL_HOST_ENV}=1`)}; then echo ${WSL_HOST_LAUNCH}; ` +
    `else echo ${OTHER_LAUNCH}; fi; fi;; esac`
  )
}

function parseLaunchMode(output: string): WslNephdevdLaunchMode {
  // A pid file without its newline runs the pid and the answer together.
  return output.includes(WSL_HOST_LAUNCH)
    ? 'wsl-host'
    : output.includes(OTHER_LAUNCH)
      ? 'other'
      : 'unknown'
}

function parsePid(output: string): number | null {
  const pid = Number.parseInt(output, 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

export async function readWslNephdevdPid(
  context: WslContext,
  fullVersion: string,
  signal?: AbortSignal
): Promise<number | null> {
  return parsePid(
    await execCommand(context.connection, pidCommand(context, fullVersion), { signal })
  )
}

/** Each section ends with a marker on its own line; the newline before it is the probe's own. */
export function wslNephdevdActiveProbeCommand(context: WslContext, fullVersion: string): string {
  const installDir = managedNephdevdInstallDir(context, fullVersion)
  const end = `printf '\\n%s\\n' ${SECTION_END}`
  return [
    nephdevdLivenessProbeCommand(context.host, installDir),
    end,
    readNephdevdReadinessNowCommand(context.host, installDir),
    end,
    pidCommand(context, fullVersion),
    // Same section as the pid: parsePid reads only its first number.
    launchModeCommand(context, fullVersion)
  ].join('\n')
}

export async function probeWslActiveNephdevd(
  context: WslContext,
  localNephdevdDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<{ readiness: ServeReadiness; pid: number | null; launch: WslNephdevdLaunchMode }> {
  const output = await execNephdevdRemote(
    { conn: context.connection, host: context.host, signal },
    wslNephdevdActiveProbeCommand(context, fullVersion)
  )
  const sections = output.split(`\n${SECTION_END}\n`)
  if (sections.length !== 3) {
    throw new NephdevdActiveReadinessError(
      'unverifiable',
      `nephdevd ${fullVersion} process state is unverifiable.`
    )
  }
  const [liveness = '', readiness = '', pid = ''] = sections
  const expectation = { buildHash: computeLocalNephdevdBuildHash(localNephdevdDir), fullVersion }
  assertActiveNephdevdLive(liveness, expectation)
  return {
    readiness: activeNephdevdReadinessFromOutput(context.host, readiness, expectation),
    pid: parsePid(pid),
    launch: parseLaunchMode(pid)
  }
}
