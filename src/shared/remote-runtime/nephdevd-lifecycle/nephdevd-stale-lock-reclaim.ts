/** Explicit lock recovery for cases automatic startup cannot judge, such as shared-home reboot (#32177).
 * Dependency-free so clients, CLI and launcher share the command/result. */
import { quotePosixShellUnlessPlain } from '../../shell/launch/shell-argument-quoting'
import { isBunCompiledExecutable } from '../../runtime/bun-compiled-executable'

export const NEPHDEVD_RECLAIM_STALE_LOCK_FLAG = '--reclaim-stale-lock'
export const NEPHDEVD_STALE_LOCK_DATA_ROOT_FLAG = '--data-root'
/** Pin confirmation to dry-run evidence. Clients probe this flag in bundles; reclaim alone cannot confirm safely. */
export const NEPHDEVD_STALE_LOCK_EXPECT_NONCE_FLAG = '--expect-nonce'

/** `--json` prints one of these; the exit code names the status too. */
export type NephdevdStaleLockReclaimStatus = 'none' | 'eligible' | 'refused' | 'reclaimed'

export type NephdevdStaleLockEvidence = {
  pid: number
  host: string
  bootId: string
  currentBootId: string
  ageMinutes: number
  /** The record's own nonce, for `--expect-nonce`; absent from builds before the pin. */
  nonce?: string
}

// Why `none` is not 0: a command pointed at the wrong data root must never read as a recovery.
export const NEPHDEVD_STALE_LOCK_RECLAIM_EXIT_CODES: Record<NephdevdStaleLockReclaimStatus, number> = {
  reclaimed: 0,
  refused: 1,
  eligible: 2,
  none: 4
}

/** Managed hosts lack nephdev/nephdevd on PATH, so pasteable hints must name the holder’s runtime, entry and data root. */
export type NephdevdReclaimHintRuntime = { execPath: string; entry: string | undefined }

export function nephdevdStaleLockReclaimCommand(
  dataRoot: string,
  runtime: NephdevdReclaimHintRuntime | null
): string {
  const program =
    runtime?.entry && isBunCompiledExecutable(runtime.entry)
      ? quotePosixShellUnlessPlain(runtime.execPath)
      : runtime?.entry
        ? `${quotePosixShellUnlessPlain(runtime.execPath)} ${quotePosixShellUnlessPlain(runtime.entry)}`
        : 'nephdev serve'
  return `${program} ${NEPHDEVD_RECLAIM_STALE_LOCK_FLAG} ${NEPHDEVD_STALE_LOCK_DATA_ROOT_FLAG} ${quotePosixShellUnlessPlain(dataRoot)}`
}
