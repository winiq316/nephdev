import type { NephdevCloudTeamPolicy } from './nephdev-cloud-team-policy'

export type NephdevCloudCapabilityFlags = Record<string, boolean>

export type NephdevCloudCapabilities = {
  flags: NephdevCloudCapabilityFlags
  refreshedAt: number
  teamPolicy?: NephdevCloudTeamPolicy
  /** The web console's https origin, as auth advertises it (its ticket URLs land there). */
  consoleOrigin?: string
}

/**
 * The Relay one-link rollout, resolved per account by NephDev Cloud (permille plus an account
 * allowlist on the server); absent means off.
 */
export const NEPHDEV_CLOUD_RELAY_ONE_LINK_FLAG = 'relay.oneLink'

/** Sharing agents with teammates, resolved per account by NephDev Cloud; absent means off. */
export const NEPHDEV_CLOUD_TEAM_SHARING_FLAG = 'bots.teamSharing'

/** Feishu/Lark connector rollout, resolved per account by NephDev Cloud allowlist; absent means off. */
export const NEPHDEV_CLOUD_LARK_CONNECTOR_FLAG = 'bots.larkConnector'
