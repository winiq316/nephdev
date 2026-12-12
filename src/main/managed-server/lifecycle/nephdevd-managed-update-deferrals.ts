import type { NephdevdManagedDeferral } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import type { NephdevdActivationRecord } from '../activation/nephdevd-activation-record'

type RecordedDeferral = NephdevdManagedDeferral & { deferredAt: string }

/** Which activation a host is on: a version alone repeats when a host moves away and back. */
export type NephdevdIncumbent = Pick<NephdevdActivationRecord, 'active' | 'activatedAt'>

type StoredDeferral = RecordedDeferral & {
  /** The host's activation when the deferral was recorded. */
  incumbentAtDeferral: NephdevdIncumbent
}

const deferrals = new Map<string, StoredDeferral>()

export function recordManagedNephdevdUpdateDeferral(
  environmentId: string,
  deferral: NephdevdManagedDeferral,
  incumbent: NephdevdIncumbent,
  now = new Date()
): void {
  deferrals.set(environmentId, {
    ...deferral,
    deferredAt: now.toISOString(),
    incumbentAtDeferral: { active: incumbent.active, activatedAt: incumbent.activatedAt }
  })
}

export function clearManagedNephdevdUpdateDeferral(environmentId: string): void {
  deferrals.delete(environmentId)
}

/** Forget a deferral once the host's activation moves, since it described a host state that is gone
 *  (builds of one release differ only by an unorderable content hash, #38400), or once its candidate
 *  is the build the host runs, since nothing is left to update. */
export function currentManagedNephdevdUpdateDeferral(
  environmentId: string,
  incumbent: NephdevdIncumbent
): RecordedDeferral | null {
  const stored = deferrals.get(environmentId)
  if (!stored) {
    return null
  }
  const { incumbentAtDeferral, ...deferral } = stored
  if (
    incumbent.active === deferral.candidateVersion ||
    incumbentAtDeferral.active !== incumbent.active ||
    incumbentAtDeferral.activatedAt !== incumbent.activatedAt
  ) {
    clearManagedNephdevdUpdateDeferral(environmentId)
    return null
  }
  return deferral
}
