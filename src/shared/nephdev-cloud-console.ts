// The NephDev web console, where team and admin settings are managed. The desktop only links to it;
// main opens the page in the system browser through a single-use ticket URL from auth.
import type { NephdevProfileAuthStatus } from './nephdev-profiles/nephdev-profiles'

/** The capability auth sets for accounts that can use the web console. */
export const NEPHDEV_CLOUD_CONSOLE_CAPABILITY = 'billing'

const NEPHDEV_CLOUD_CONSOLE_SECTIONS = ['home'] as const
export type NephdevCloudConsoleSection = (typeof NEPHDEV_CLOUD_CONSOLE_SECTIONS)[number]

export type NephdevCloudConsoleOpenArgs = { section: NephdevCloudConsoleSection }

export type NephdevCloudConsoleOpenResult =
  /** `ticketError`: a signed-in desktop's ticket failed or pointed off the allowed origins. */
  | { status: 'opened'; signedIn: boolean; ticketError?: 'failed' | 'rejected' }
  | { status: 'unconfigured' }
  | { status: 'failed'; error: string }

export function isNephdevCloudConsoleSection(value: unknown): value is NephdevCloudConsoleSection {
  return NEPHDEV_CLOUD_CONSOLE_SECTIONS.some((section) => section === value)
}

/** UI only: the console re-checks access server side. */
export function isNephdevCloudConsoleAvailable(auth: NephdevProfileAuthStatus | null): boolean {
  return (
    auth?.state === 'connected' && auth.capabilities?.flags[NEPHDEV_CLOUD_CONSOLE_CAPABILITY] === true
  )
}
