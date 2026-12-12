// Whether bots are on: the user's setting, unless their NephDev Cloud team blocks them. Kept apart from the bot
// catalog so workspace activation and the app rail can read it without importing the catalog (which imports them).
import type { AppState } from '@/store/types'
import {
  isNephdevCloudTeamFeatureBlocked,
  NEPHDEV_CLOUD_TEAM_POLICY_FLAGS
} from '../../../shared/nephdev-profiles/nephdev-cloud-team-policy'

export function selectBotsEnabled(
  state: Pick<AppState, 'settings' | 'nephdevProfileAuthStatus'>
): boolean {
  return (
    state.settings?.botsEnabled !== false &&
    !isNephdevCloudTeamFeatureBlocked(state.nephdevProfileAuthStatus, NEPHDEV_CLOUD_TEAM_POLICY_FLAGS.bots)
  )
}
