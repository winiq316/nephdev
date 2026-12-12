import { uptime } from 'node:os'
import type { NephdevdUnexpectedExit } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-unexpected-exit'
import type { NephdevdLockRecord } from '../instance-lock/nephdevd-instance-lock-record'

/** A reclaimed nephdevd lock from this boot means that run died; without boot evidence a reboot cannot be ruled out. */
export function reclaimedUnexpectedExit(
  holder: NephdevdLockRecord,
  self: Pick<NephdevdLockRecord, 'bootId'>,
  // Linux reads the kernel boot time; elsewhere the OS uptime gives it.
  bootStartedAtMs: number = Date.now() - uptime() * 1000
): NephdevdUnexpectedExit | null {
  const sameBoot =
    holder.bootId && self.bootId
      ? holder.bootId === self.bootId
      : Date.parse(holder.acquiredAt) >= bootStartedAtMs
  return holder.role !== 'desktop' && sameBoot
    ? { pid: holder.pid, version: holder.version, acquiredAt: holder.acquiredAt }
    : null
}

let previousUnexpectedExit: NephdevdUnexpectedExit | null = null
let runFailed = false

/** A fatal stop keeps the instance lock, so the next start reports this run as unexpected. */
export function markNephdevdRunFailed(): void {
  runFailed = true
}

export function nephdevdRunFailed(): boolean {
  return runFailed
}

/** Set once from the startup lock acquisition, before readiness publishes health. */
export function recordNephdevdPreviousUnexpectedExit(exit: NephdevdUnexpectedExit | null): void {
  previousUnexpectedExit = exit
}

export function nephdevdPreviousUnexpectedExit(): NephdevdUnexpectedExit | null {
  return previousUnexpectedExit
}
