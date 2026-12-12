import { NephdevdWindowsLaunchFailedError } from '../install/nephdevd-remote-launch-windows'
import { NephdevdLaunchReadinessError } from './nephdevd-active-readiness'

/** A launch that ended a run: it never became ready, or the host reported it could not start. */
export function isNephdevdLaunchFailure(error: unknown): error is Error {
  return (
    error instanceof NephdevdLaunchReadinessError || error instanceof NephdevdWindowsLaunchFailedError
  )
}

/** Only a readiness failure had a running nephdevd, whose death the next nephdevd will report. */
export function nephdevdLaunchFailureRanProcess(error: Error): boolean {
  return error instanceof NephdevdLaunchReadinessError
}
