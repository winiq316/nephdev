import { NEPHDEV_CLOUD_TEAM_POLICY_FLAGS } from '../../shared/nephdev-profiles/nephdev-cloud-team-policy'
import { isTeamFeatureBlocked } from '../nephdev-profiles/cloud-auth/active-team-capabilities'

export function isKeepAwakeBlockedByTeam(): boolean {
  return isTeamFeatureBlocked(NEPHDEV_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
}
