import { errorMessage } from '../../../shared/errors/error-message'
import {
  NephdevdPreflightUnansweredError,
  preflightInstalledNephdevd
} from '../install/nephdevd-remote-preflight'

type NephdevdCandidatePreflightFailure = {
  // A failed preflight is remembered as host incompatibility; an unanswered one is retried next connect.
  code: 'nephdevd_candidate_preflight_failed' | 'nephdevd_candidate_preflight_unanswered'
  failure: string
}

/** Preflight before any stop; asked to, the candidate also names the daemon generations under the served data root. */
export async function preflightNephdevdCandidate(
  options: Omit<Parameters<typeof preflightInstalledNephdevd>[0], 'probeDaemonsUnder'> & {
    userDataDir: string
  },
  probeDaemons: boolean
): Promise<
  { hostDaemonProtocols: readonly number[] | undefined } | NephdevdCandidatePreflightFailure
> {
  try {
    const answer = await preflightInstalledNephdevd({
      ...options,
      ...(probeDaemons ? { probeDaemonsUnder: options.userDataDir } : {})
    })
    return { hostDaemonProtocols: answer.liveDaemonProtocols ?? undefined }
  } catch (error) {
    options.signal?.throwIfAborted()
    return {
      code:
        error instanceof NephdevdPreflightUnansweredError
          ? 'nephdevd_candidate_preflight_unanswered'
          : 'nephdevd_candidate_preflight_failed',
      failure: `Candidate profile preflight failed; the incumbent was not stopped: ${errorMessage(error)}`
    }
  }
}
