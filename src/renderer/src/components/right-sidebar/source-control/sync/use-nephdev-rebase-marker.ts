import { useEffect } from 'react'
import type { GitUpstreamStatus } from '../../../../../../shared/git/status/git-status-types'
import type { SourceControlWorktreeOperationState } from '../panel/use-worktree-operation-state'
import type { NephdevRebaseMarker } from '../panel/worktree-operation-store'
import { nephdevRebaseMarkerIsRetired, nephdevRebaseMarkerMatches } from './nephdev-rebase-marker'

/** After NephDev's own rebase, hide Pull/Sync/FF/Push while the branch still diverges from the same tip. */
export function useNephdevRebaseMarker({
  branchName,
  operationStore,
  nephdevRebase,
  remoteStatus
}: {
  branchName: string
  operationStore: SourceControlWorktreeOperationState['operationStore']
  nephdevRebase: NephdevRebaseMarker | null
  remoteStatus: GitUpstreamStatus | undefined
}): boolean {
  const applies =
    nephdevRebase !== null && nephdevRebaseMarkerMatches(nephdevRebase, branchName, remoteStatus)
  const retired =
    nephdevRebase !== null && nephdevRebaseMarkerIsRetired(nephdevRebase, branchName, remoteStatus)
  // Readings right after the rebase are still pre-rebase ones; only a seen match arms mismatch retirement.
  const promote = applies && nephdevRebase?.state === 'done'
  const matchedBehind = remoteStatus?.behind
  useEffect(() => {
    const current = operationStore.getState().nephdevRebase
    if (retired) {
      operationStore.setState({ nephdevRebase: null })
    } else if (promote && current) {
      operationStore.setState({
        nephdevRebase: { ...current, state: 'active', behind: matchedBehind }
      })
    }
  }, [matchedBehind, operationStore, promote, retired])
  return applies && !retired
}
