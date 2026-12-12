import type {
  NephdevCloudCapabilities,
  NephdevCloudOrgSummary,
  NephdevProfileCloudSummary
} from '../../../shared/nephdev-profiles/nephdev-profiles'

export type NephdevCloudSessionExchangeResponse = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  cloud: NephdevProfileCloudSummary
  organizations?: NephdevCloudOrgSummary[]
  capabilities: NephdevCloudCapabilities
  /** From a refresh that sent this install's machine id, on an auth service that issues it. */
  wakeToken?: NephdevCloudWakeToken
}

/** Opens the invite wake socket only; refused as any other token. */
export type NephdevCloudWakeToken = { token: string; expiresAt: number }
