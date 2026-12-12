import {
  compareAppVersions,
  isValidAppVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import type { NephdevdManagedPastLiveTerminals } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import type { NephdevdActivationRecord } from '../activation/nephdevd-activation-record'
import type { NephdevdUpdateForce } from '../activation/nephdevd-update-plan'
import {
  refuseNephdevdHostDowngrade,
  type NephdevdHostVersionRefusal
} from '../activation/nephdevd-host-version-admission'

export type ManagedNephdevdAutoUpdateSkip =
  | 'current'
  | 'no-template'
  | 'rolled-back'
  | 'failed-before'
  | 'migrating'
  | NephdevdHostVersionRefusal

/** Connect honors all skips; Update retries local failures/rollbacks; Force also lifts version skips. */
export type NephdevdUpdateIntent = 'connect' | 'update' | 'force'

export type ManagedNephdevdAutoUpdatePlan =
  | { action: 'update' }
  | { action: 'skip'; reason: ManagedNephdevdAutoUpdateSkip }

export function planManagedNephdevdAutoUpdate(input: {
  record: NephdevdActivationRecord
  candidateVersion: string | null
  appVersion: string
  failedBefore: boolean
}): ManagedNephdevdAutoUpdatePlan {
  const { record, candidateVersion } = input
  if (!candidateVersion) {
    return { action: 'skip', reason: 'no-template' }
  }
  if (record.active === candidateVersion) {
    return { action: 'skip', reason: 'current' }
  }
  if (record.rolledBackFrom === candidateVersion) {
    return { action: 'skip', reason: 'rolled-back' }
  }
  const refusal = refuseNephdevdHostDowngrade(record, candidateVersion, input.appVersion)
  if (refusal) {
    return { action: 'skip', reason: refusal }
  }
  // A stopped host has no serving fallback; retry even after a prior failed attempt.
  if (record.active === null && record.previous !== null) {
    return { action: 'update' }
  }
  return input.failedBefore ? { action: 'skip', reason: 'failed-before' } : { action: 'update' }
}

export function planNephdevdUpdateForIntent(
  intent: NephdevdUpdateIntent,
  input: Parameters<typeof planManagedNephdevdAutoUpdate>[0]
): ManagedNephdevdAutoUpdatePlan {
  if (intent === 'force') {
    return { action: 'update' }
  }
  if (intent === 'connect') {
    return planManagedNephdevdAutoUpdate(input)
  }
  const { rolledBackFrom: _retried, ...record } = input.record
  return planManagedNephdevdAutoUpdate({ ...input, record, failedBefore: false })
}

/** Full force over an uncounted census ends terminals nephdevd runs itself, so it needs a confirmation, never a bare force. */
export function managedNephdevdUpdateForce(input: {
  force?: boolean
  pastLiveTerminals?: NephdevdManagedPastLiveTerminals
  /** The caller confirmed terminals nephdevd runs itself end, as CLI `--force --yes` does. */
  endInProcessTerminals?: boolean
}): NephdevdUpdateForce | undefined {
  if (input.pastLiveTerminals) {
    return input.pastLiveTerminals.uncounted ? true : 'live-terminals'
  }
  if (!input.force) {
    return input.force
  }
  return input.endInProcessTerminals === true ? true : 'live-terminals'
}

export function admitNephdevdRecordForIntent(
  intent: NephdevdUpdateIntent,
  appVersion: string
): (record: NephdevdActivationRecord, candidateVersion: string) => string | null {
  return (record, candidateVersion) =>
    nephdevdUpdateSkipRefusal(
      planNephdevdUpdateForIntent(intent, {
        record,
        candidateVersion,
        appVersion,
        failedBefore: false
      }),
      record,
      candidateVersion,
      appVersion
    )
}

export function nephdevdUpdateSkipRefusal(
  plan: ManagedNephdevdAutoUpdatePlan,
  record: NephdevdActivationRecord,
  candidateVersion: string,
  appVersion: string
): string | null {
  if (plan.action !== 'skip' || plan.reason === 'current') {
    return null
  }
  return plan.reason === 'rolled-back'
    ? `This host's server rolled back from ${candidateVersion}, so a connect does not activate ` +
        'it again; choose Update or Force to retry it.'
    : `NephDev ${record.activeAppVersion} last ran this host's server, newer than this ` +
        `NephDev (${appVersion}). Update NephDev to start it.`
}

/** Content hashes cannot order updates: compare NephDev versions, or for legacy hosts offer only this desktop's previously deferred build. */
export function availableManagedNephdevdUpdate(input: {
  record: NephdevdActivationRecord
  candidateVersion: string | null
  appVersion: string
  /** The build this desktop's last Update or connect deferred on this host. */
  deferredCandidateVersion: string | null
}): string | null {
  const { record, candidateVersion, appVersion } = input
  const hostAppVersion = record.activeAppVersion
  if (!candidateVersion || record.active === null || !isValidAppVersion(appVersion)) {
    return null
  }
  const ordered = hostAppVersion
    ? isValidAppVersion(hostAppVersion) && compareAppVersions(appVersion, hostAppVersion) >= 0
    : input.deferredCandidateVersion === candidateVersion
  if (!ordered) {
    return null
  }
  // Connect rules: a build the user rolled back from is not advertised again.
  const plan = planManagedNephdevdAutoUpdate({
    record,
    candidateVersion,
    appVersion,
    failedBefore: false
  })
  return plan.action === 'update' ? candidateVersion : null
}

/** Update anyway was confirmed over one incumbent build; a build activated since then voids it. */
export function admitConfirmedIncumbent(
  admit: (record: NephdevdActivationRecord, candidateVersion: string) => string | null,
  incumbentVersion: string | null
): (record: NephdevdActivationRecord, candidateVersion: string) => string | null {
  return (record, candidateVersion) =>
    record.active !== incumbentVersion
      ? "This host's server changed since the update was confirmed. Review it and update again."
      : admit(record, candidateVersion)
}
