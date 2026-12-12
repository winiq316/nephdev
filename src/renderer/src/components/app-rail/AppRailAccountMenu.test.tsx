import { describe, expect, it } from 'vitest'
import type { NephdevProfileCloudSummary } from '../../../../shared/nephdev-profiles/nephdev-profiles'
import { appRailAccount } from './AppRailAccountMenu'

const CLOUD: NephdevProfileCloudSummary = {
  cloudProfileId: 'c1',
  userId: 'u1',
  email: 'alex@example.com',
  displayName: 'Alex Chen',
  linkedAt: 1
}

describe('appRailAccount', () => {
  it('prefers the display name, then the email, then the fallback', () => {
    expect(appRailAccount(CLOUD, 'NephDev account')).toEqual({
      name: 'Alex Chen',
      email: 'alex@example.com',
      initial: 'A'
    })
    expect(appRailAccount({ ...CLOUD, displayName: '  ' }, 'NephDev account').name).toBe(
      'alex@example.com'
    )
    expect(appRailAccount(undefined, 'NephDev account')).toEqual({
      name: 'NephDev account',
      email: undefined,
      initial: 'O'
    })
  })
})
