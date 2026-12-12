import { useAppStore } from '@/store'
import {
  isNephdevCloudTeamFeatureBlocked,
  type NephdevCloudTeamFeatureFlag
} from '../../../shared/nephdev-profiles/nephdev-cloud-team-policy'

export function useNephdevTeamFeatureBlocked(flag: NephdevCloudTeamFeatureFlag): boolean {
  return useAppStore((state) => isNephdevCloudTeamFeatureBlocked(state.nephdevProfileAuthStatus, flag))
}
