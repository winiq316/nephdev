import '../memory/host-malloc-tunables-claim'
import '../ipc/pty/host-env/inherited-nephdev-identity-claim'
import '../layout-owner/server-layout-owner-claim'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import {
  NEPHDEVD_VERSION,
  NEPHDEVD_VERSION_FILENAME
} from '../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import { installSiblingDir } from '../../shared/runtime/install-sibling-require'
import { main } from './serve-startup/nephdevd-command-startup'
import { resolveNephdevdExitCode } from './serve-startup/nephdevd-exit-code'
import { reserveServeStdoutForReadiness } from '../server/serve-stdout-boundary'
import {
  evaluateNephdevdNativePreflightReport,
  runNephdevdNativePreflightVerdict
} from './native-runtime/nephdevd-native-preflight'
import {
  NEPHDEVD_PROFILE_PREFLIGHT_FLAG,
  NEPHDEVD_STARTUP_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/nephdevd-distribution/nephdevd-profile-preflight'
import { onNodePtyLoadFailure } from '../providers/pty/node-pty-load-failure'
import {
  confirmBundledNephdevdStartupQualified,
  discardBundledNephdevdStartupQualification,
  forgetBundledNephdevdStartupQualification,
  preflightBundledNephdevdStartup,
  runNephdevdProfilePreflight
} from './runtime-launch/nephdevd-profile-preflight'
import { assertNephdevdServerRuntime } from './runtime-launch/nephdevd-bundled-runtime'
import {
  formatNephdevdNativePreflightReport,
  NEPHDEVD_NATIVE_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/nephdevd-distribution/nephdevd-native-preflight-report'
import {
  NEPHDEVD_CANCEL_MANAGED_STOP_FLAG,
  NEPHDEVD_COMPLETE_MANAGED_STOP_FLAG
} from '../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import {
  NEPHDEVD_WINDOWS_BREAKAWAY_CONTRACT,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG
} from '../../shared/remote-runtime/nephdevd-lifecycle/windows-breakaway-launch'
import { runWindowsBreakawayLaunchIfRequested } from './runtime-launch/windows-breakaway-launcher'
import { parseArgs } from './serve-startup/nephdevd-command-arguments'
import { NEPHDEVD_RECLAIM_STALE_LOCK_FLAG } from '../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stale-lock-reclaim'
import { installFatalSignalListenerGuard } from '../crash-reporting/fatal-signal-listener-guard'
import { probeRustPtyHostReadiness } from '../pty/rust-pty-host/rust-pty-binary-path'
import { NEPHDEVD_STARTUP_FAILURE_PREFIX } from '../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-startup-failure'

// A fatal V8 trap must crash, never spin on a JS fault-signal listener.
installFatalSignalListenerGuard()

function failStartup(error: unknown): void {
  console.error(NEPHDEVD_STARTUP_FAILURE_PREFIX, error)
  // Distinguish configuration refusals so supervisors cannot restart-spin on them.
  process.exit(resolveNephdevdExitCode(error))
}

// A resolved plain-Node module graph proves the build guard; skip probes, ports and data-root locks.
if (process.argv.includes('--nephdevd-smoke-load-check')) {
  // Activation loads lazily at startup; load it here so the guard still covers its graph.
  void import('../backend/core-runtime-activation').then(() => process.exit(0), failStartup)
} else if (process.argv[2] === '--nephdevd-structured-provider-load-check') {
  // One-shot launch and stop commands must skip server startup and preflights.
  void import('./native-runtime/nephdevd-structured-provider-smoke')
    .then(({ smokeLoadNephdevdStructuredProviders }) => smokeLoadNephdevdStructuredProviders())
    .then(() => process.exit(0))
    .catch(failStartup)
} else if (process.argv[2] === WINDOWS_BREAKAWAY_LAUNCH_FLAG) {
  runWindowsBreakawayLaunchIfRequested(NEPHDEVD_WINDOWS_BREAKAWAY_CONTRACT, process.argv)
} else if (
  process.argv[2] === NEPHDEVD_COMPLETE_MANAGED_STOP_FLAG ||
  process.argv[2] === NEPHDEVD_CANCEL_MANAGED_STOP_FLAG
) {
  void import('./host-lifecycle/managed-stop/nephdevd-managed-stop-command').then(
    ({ runNephdevdManagedStopCommandAndExit }) =>
      runNephdevdManagedStopCommandAndExit(process.argv.slice(2))
  )
} else if (process.argv[2] === NEPHDEVD_RECLAIM_STALE_LOCK_FLAG) {
  void import('./instance-lock/nephdevd-stale-lock-reclaim').then(
    ({ runNephdevdStaleLockReclaimCommandAndExit }) =>
      runNephdevdStaleLockReclaimCommandAndExit(process.argv.slice(2))
  )
} else {
  startNephdevdProcess()
}

async function readNephdevdCliVersion(): Promise<string> {
  try {
    const raw = (
      await readFile(join(installSiblingDir(dirname(__filename)), NEPHDEVD_VERSION_FILENAME), 'utf8')
    ).trim()
    if (raw) {
      return raw
    }
  } catch {
    // Fall back to the compiled version constant when `.version` is absent (dev runs).
  }
  return NEPHDEVD_VERSION
}

function startNephdevdProcess(): void {
  try {
    const argv = process.argv.slice(2)
    if ((argv.includes('--version') || argv.includes('-v')) && parseArgs(argv).version) {
      void readNephdevdCliVersion().then((version) => {
        process.stdout.write(`${version}\n`)
        process.exit(0)
      }, failStartup)
      return
    }
    if ((argv.includes('--help') || argv.includes('-h')) && parseArgs(argv).help) {
      void main(argv).catch(failStartup)
      return
    }
    assertNephdevdServerRuntime()
    const flag = process.argv[2]
    if (flag === NEPHDEVD_NATIVE_PREFLIGHT_FLAG && process.argv.length === 3) {
      void evaluateNephdevdNativePreflightReport()
        .then(({ status, reason }) => {
          const report = formatNephdevdNativePreflightReport(status, reason)
          process.stdout.write(`${report}\n`, () => process.exit(0))
        })
        .catch(failStartup)
    } else if (
      (flag === NEPHDEVD_STARTUP_PREFLIGHT_FLAG && process.argv.length === 4) ||
      (flag === NEPHDEVD_PROFILE_PREFLIGHT_FLAG &&
        (process.argv.length === 4 || process.argv.length === 5))
    ) {
      void runNephdevdProfilePreflight(process.argv[3], {
        nativeFeatures: flag === NEPHDEVD_PROFILE_PREFLIGHT_FLAG,
        servedUserDataPath: process.argv[4]
      })
        // The owner reads EOF; lingering native handles must not keep this probe alive.
        .then(() => process.stdout.write('', () => process.exit(0)))
        .catch(failStartup)
    } else {
      // Stdout is the readiness API; send incidental diagnostics to stderr.
      reserveServeStdoutForReadiness()
      void preflightBundledNephdevdStartup()
        .then(async (qualified) => {
          onNodePtyLoadFailure(() => void discardBundledNephdevdStartupQualification())
          // Probe before deferred node-pty loading can crash this process; skip when a slot already
          // qualified on this unchanged host or the Rust nephdev-terminal-host binary passes its probe.
          const rustPtyHost = qualified ? 'ready' : await probeRustPtyHostReadiness()
          if (
            runNephdevdNativePreflightVerdict({ qualified: rustPtyHost === 'ready', rustPtyHost }) !==
            'ok'
          ) {
            forgetBundledNephdevdStartupQualification()
          }
          return main()
        })
        .then(confirmBundledNephdevdStartupQualified)
        .catch(failStartup)
    }
  } catch (error) {
    failStartup(error)
  }
}
