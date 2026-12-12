/** Cuts a supervised server over to a staged build under the activation journal, so any interruption ends on one proven slot. */
import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import type { ProcessSpec } from '@nephdev/process-host/process-spec'
import { errorMessage } from '../../../../shared/errors/error-message'
import { NEPHDEVD_STARTUP_READINESS_TIMEOUT_MS } from '../../../../shared/remote-runtime/nephdevd-distribution/nephdevd-profile-preflight'
import type { ServeNephdevAppArgs } from '../../../../shared/remote-runtime/serve-supervisor/nephdevd-serve-argv'
import type { NephdevdBaseIdentity } from '../../../../main/managed-server/activation/nephdevd-activation-record'
import type { NephdevdSlotIdentity } from '../../../../main/managed-server/activation/nephdevd-recovery-slot'
import type { NephdevdHostTransport } from '../../../../main/managed-server/install/nephdevd-host-transport'
import {
  captureNephdevdActivationSnapshot,
  computeRemoteInstallDir,
  createNephdevdActivationTransaction,
  NEPHDEVD_INSTALL_MODEL,
  nephdevdSnapshotDirName,
  readNephdevdActivationRecordStrict,
  readNephdevdCandidateProcess,
  readRemoteNephdevdBuildHash,
  resolveNephdevdActivationReadinessTimeout,
  resolveNephdevdSlotIdentity,
  withNephdevdActivationCandidateProcess,
  withNephdevdActivationIncumbentStopped,
  withNephdevdActivationLock,
  withNephdevdActivationSnapshot,
  writeNephdevdActivationTransaction
} from '../../../../main/managed-server/nephdevd-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { nephdevdServeProcessSpec } from '../startup/serve-nephdevd-launch'
import { supervisedStopSignal } from '../supervision/serve-supervised-stop'
import {
  launchForegroundCandidate,
  type CandidateSupervisionHandoff
} from './serve-nephdevd-candidate-launch'
import {
  commitActivatedNephdevdSlot,
  nephdevdSettlementMaintenance,
  settleUnactivatedNephdevdCandidate,
  type NephdevdSettlementMaintenance
} from './serve-nephdevd-cutover-settlement'
import {
  claimPendingNephdevdActivationIntent,
  consumePendingNephdevdActivationIntent,
  refusePendingNephdevdActivationIntent,
  type ServeChildExit
} from './serve-nephdevd-pending-intent'
import { resolveNephdevdSlotRuntime } from './serve-nephdevd-pinned-runtime'
import { readBaseTarballManifest } from './serve-nephdevd-slot-selection'
import {
  rememberSupervisorFenceTokens,
  reserveSupervisedProfileState,
  supervisedNephdevdSlotOptions
} from './serve-nephdevd-recovery-options'

/** A committed candidate that is still running, for ordinary supervision to adopt. */
export type RunningNephdevdCandidate = {
  spec: ProcessSpec
  child: ChildProcess
  handoff: CandidateSupervisionHandoff
}

export type SupervisedNephdevdCutoverResult =
  | { kind: 'none' }
  /** `running` is null when the child ended during the commit: boot the committed slot. */
  | {
      kind: 'activated'
      running: RunningNephdevdCandidate | null
      maintenance: NephdevdSettlementMaintenance
    }
  /** State is proven as the incumbent left it: start the incumbent again. */
  | { kind: 'rolled-back'; maintenance: NephdevdSettlementMaintenance | null }
  | { kind: 'interrupted' }
  /** Fence, journal and snapshot are retained; nothing may be started against this profile. */
  | { kind: 'fenced'; reason: string }
  /** The journal decides at the next boot selection. */
  | { kind: 'unresolved'; reason: string }

export async function executeSupervisedNephdevdCutover(options: {
  appRoot: string
  userDataPath: string
  args: ServeNephdevAppArgs
  baseEnv: NodeJS.ProcessEnv
  webClientRoot?: string
  speechRecognizerDir?: string
  /** How the server that may have requested the cutover ended. */
  exit: ServeChildExit
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  spawnChild: (spec: ProcessSpec) => ChildProcess
  readinessTimeoutMs?: number
  log?: (line: string) => void
}): Promise<SupervisedNephdevdCutoverResult> {
  const { userDataPath } = options
  const isStopped = (): boolean => supervisedStopSignal().aborted
  const claimed = await claimPendingNephdevdActivationIntent({
    userDataPath,
    exit: options.exit,
    isStopped
  })
  if (claimed.kind !== 'intent') {
    return claimed
  }
  const { intent } = claimed
  const { candidateVersion } = intent
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`))
  const slotOpts = supervisedNephdevdSlotOptions(options)
  rememberSupervisorFenceTokens(userDataPath)

  let running: RunningNephdevdCandidate | null = null
  let maintenance: NephdevdSettlementMaintenance | null = null
  let reservation: ReturnType<typeof reserveSupervisedProfileState> | undefined
  const unreserve = (): void => void reservation?.release()
  const activated = (): SupervisedNephdevdCutoverResult => ({
    kind: 'activated',
    running,
    maintenance: maintenance ?? { transactionId: '', settled: 'activated', candidateVersion }
  })
  try {
    return await withNephdevdActivationLock<SupervisedNephdevdCutoverResult>(
      slotOpts,
      async (lock) => {
        const refuse = async (why: string): Promise<SupervisedNephdevdCutoverResult> => {
          await refusePendingNephdevdActivationIntent(userDataPath, intent, why)
          return { kind: 'rolled-back', maintenance: null }
        }
        const recordBefore = await readNephdevdActivationRecordStrict(slotOpts)
        const candidateDir = computeRemoteInstallDir(
          NEPHDEVD_INSTALL_MODEL,
          userDataPath,
          candidateVersion
        )
        const runtime = await resolveNephdevdSlotRuntime(options, candidateDir)
        if (!runtime) {
          return refuse(`candidate slot ${candidateVersion} is missing its runtime executable.`)
        }
        // Without a provable way back the incumbent is restarted rather than replaced.
        let incumbent: NephdevdSlotIdentity
        let previousBase: NephdevdBaseIdentity | undefined
        try {
          const base = recordBefore.active ? null : await readBaseTarballManifest(options.appRoot)
          // A newer base tarball can serve under an older record; that record's slot is not the build to return to.
          const recorded = recordBefore.active ? recordBefore.activeAppVersion : base?.appVersion
          if (recorded !== intent.fromVersion) {
            throw new Error(
              `server ${intent.fromVersion} asked for the update, but the profile records ${recorded ?? 'no build'}.`
            )
          }
          if (recordBefore.active) {
            incumbent = await resolveNephdevdSlotIdentity(slotOpts, recordBefore.active)
          } else {
            if (!base) {
              throw new Error('the base tarball manifest is missing.')
            }
            const remoteDir = join(options.appRoot, 'nephdevd')
            const buildHash = await readRemoteNephdevdBuildHash(slotOpts, remoteDir)
            incumbent = { version: base.nephdevdVersion, remoteDir, buildHash }
            previousBase = { nephdevdVersion: base.nephdevdVersion, buildHash }
          }
        } catch (error) {
          return refuse(`the build to return to could not be identified: ${errorMessage(error)}`)
        }

        const startedAt = new Date()
        let transaction = withNephdevdActivationIncumbentStopped(
          createNephdevdActivationTransaction({
            transactionId: randomUUID(),
            candidateVersion,
            appVersion: intent.candidateAppVersion,
            recordBefore,
            snapshotDirName: nephdevdSnapshotDirName(candidateVersion, startedAt.getTime()),
            now: startedAt
          }),
          startedAt
        )
        maintenance = nephdevdSettlementMaintenance(transaction, 'activated')
        // One write at a time, and settlement waits for the last: a late write must not outlive the fence.
        let journaling = Promise.resolve()
        const journal = (next: typeof transaction): Promise<void> => {
          transaction = next
          journaling = journaling.then(() => writeNephdevdActivationTransaction(slotOpts, next))
          return journaling
        }
        await journal(transaction)
        lock.retainOnError()
        await consumePendingNephdevdActivationIntent(userDataPath)

        // The identity write of a candidate that already ended must land before settlement drains the journal.
        let arming: Promise<void> | undefined
        const settle = async (
          why: string,
          launched: boolean,
          restoredResult: SupervisedNephdevdCutoverResult
        ): Promise<SupervisedNephdevdCutoverResult> => {
          await arming?.catch(() => undefined)
          await journaling.catch(() => undefined)
          unreserve()
          const settled = await settleUnactivatedNephdevdCandidate({
            slotOpts,
            userDataPath,
            intent,
            transaction,
            incumbent,
            launched,
            lock,
            why
          })
          log(`[serve] Server update to ${intent.candidateAppVersion} was not applied: ${why}`)
          return settled.restored ? restoredResult : { kind: 'fenced', reason: settled.reason }
        }
        const rolledBack: SupervisedNephdevdCutoverResult = {
          kind: 'rolled-back',
          maintenance: nephdevdSettlementMaintenance(transaction, 'rolled-back')
        }

        // No other server is admitted from the snapshot until the candidate holds the profile lock.
        try {
          reservation = reserveSupervisedProfileState(userDataPath)
        } catch (error) {
          return settle(`the profile is in use: ${errorMessage(error)}`, false, rolledBack)
        }
        const captured = await captureNephdevdActivationSnapshot(slotOpts, transaction, recordBefore)
        if (captured.state === 'failed') {
          const detail = captured.reason ? `: ${captured.reason}` : ''
          return settle(`profile state could not be snapshotted${detail}.`, false, rolledBack)
        }
        await journal(withNephdevdActivationSnapshot(transaction, captured.state, new Date()))

        const spec = nephdevdServeProcessSpec(
          {
            kind: 'nephdevd',
            runtime: runtime.runtime,
            // Node slots boot through the launcher (digest-verified); standalone Bun slots run their embedded server directly.
            entry: runtime.launcherEntry,
            version: candidateVersion
          },
          options.args,
          userDataPath,
          options.baseEnv,
          options.webClientRoot,
          options.speechRecognizerDir,
          undefined,
          { candidateTransactionId: transaction.transactionId }
        )
        log(
          `[serve] Starting candidate server ${intent.candidateAppVersion} (${candidateVersion}).`
        )
        let commit: Promise<void> | undefined
        const judged = await launchForegroundCandidate({
          spec,
          transactionId: transaction.transactionId,
          spawnChild: options.spawnChild,
          expected: { buildHash: intent.buildHash, fullVersion: candidateVersion },
          timeoutMs: resolveNephdevdActivationReadinessTimeout(
            options.readinessTimeoutMs,
            NEPHDEVD_STARTUP_READINESS_TIMEOUT_MS
          ),
          // Journaled before the child may take the profile, so recovery can stop exactly this process.
          beforeArm: (child) =>
            (arming = (async () => {
              const candidateProcess =
                child.pid === undefined ? null : await readNephdevdCandidateProcess(child.pid)
              if (!candidateProcess) {
                throw new Error('the candidate process could not be identified.')
              }
              await journal(
                withNephdevdActivationCandidateProcess(transaction, candidateProcess, new Date())
              )
              reservation?.releaseOnceOwnedBy(candidateProcess)
            })()),
          commit: () =>
            (commit = journaling.then(() =>
              commitActivatedNephdevdSlot({
                slotOpts,
                userDataPath,
                intent,
                recordBefore,
                snapshot: captured.snapshot,
                transaction,
                previousBase
              })
            ))
        })
        if (judged.outcome === 'activated') {
          running = { spec, child: judged.child, handoff: judged.handoff }
          log(`[serve] Activated server ${intent.candidateAppVersion} (${candidateVersion}).`)
          return activated()
        }
        if (commit) {
          // Once a commit write began, only the journal can say which slot owns the profile.
          const committed = await commit.then(
            () => true,
            () => false
          )
          if (committed) {
            return isStopped() ? { kind: 'interrupted' } : activated()
          }
          lock.retain()
          return {
            kind: 'unresolved',
            reason: `The commit of server ${candidateVersion} did not finish; the activation journal decides at the next start.`
          }
        }
        return judged.outcome === 'rejected'
          ? settle(judged.reason, true, rolledBack)
          : settle('the server was stopped during the cutover.', true, { kind: 'interrupted' })
      },
      () => ({ kind: 'unresolved', reason: 'Another run holds the activation fence.' })
    )
  } catch (error) {
    // A committed, running candidate stays adopted even if releasing its fence failed.
    if (running) {
      return activated()
    }
    const reason = `The cutover to server ${candidateVersion} stopped early: ${errorMessage(error)}`
    log(`[serve] ${reason}`)
    return { kind: 'unresolved', reason }
  } finally {
    unreserve()
  }
}
