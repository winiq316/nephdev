// This window's NephDev account, signed in or out, for tests and screenshots of what waits on sign-in.
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { NephdevProfileAuthStatus } from '../../../../shared/nephdev-profiles/nephdev-profiles'
import type { NativeChatBotKickoffView } from '../native-chat/native-chat-bot-kickoff-view'

export const NEPHDEV_CONNECTED: NephdevProfileAuthStatus = {
  activeProfileId: 'p1',
  configured: true,
  state: 'connected',
  persistence: 'encrypted'
}
export const NEPHDEV_SIGNED_OUT: NephdevProfileAuthStatus = { ...NEPHDEV_CONNECTED, state: 'local' }

/** Sign in as the browser would finish it: `before` runs, then the window is signed in. */
export function nephdevSignIn(before?: () => unknown): AppState['connectCurrentNephdevProfile'] {
  return async () => {
    await before?.()
    useAppStore.setState({ nephdevProfileAuthStatus: NEPHDEV_CONNECTED })
    return { status: 'connected', auth: NEPHDEV_CONNECTED, activeProfileId: 'p1', profiles: [] }
  }
}

/** A bot chat that takes every send. */
export function chatTakingSends(
  send: (text: string) => Promise<boolean>
): NativeChatBotKickoffView {
  return {
    live: false,
    send,
    sendBlockedReason: () => undefined,
    bot: null,
    sessionId: 'chat-1',
    firstScreen: null,
    firstKickoffId: null
  }
}
