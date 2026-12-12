// Whether a bot's NephDev Cloud features wait on this window's NephDev sign-in.
import { useAppStore } from '@/store'
import { useBotHostConnectorStatus } from '@/lib/bot-catalog'
import { nephdevCloudNeedsSignIn } from '../../../../shared/bots/host-nephdev-sign-in'
import type { NephdevProfileAuthStatus } from '../../../../shared/nephdev-profiles/nephdev-profiles'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

function signedOut(status: NephdevProfileAuthStatus | null): boolean {
  return status?.state === 'local' || status?.state === 'reconnect-required'
}

/** `useNephdevCloudSignedOut` for code outside React. */
export function readNephdevCloudSignedOut(hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID): boolean {
  return (
    hostId === LOCAL_EXECUTION_HOST_ID && signedOut(useAppStore.getState().nephdevProfileAuthStatus)
  )
}

/**
 * Whether NephDev Cloud features of `hostId`'s bots wait on this window's sign-in. Only this computer's:
 * Sign in here signs in this desktop, never a paired server.
 */
export function useNephdevCloudSignedOut(hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID): boolean {
  return useAppStore(
    (state) => hostId === LOCAL_EXECUTION_HOST_ID && signedOut(state.nephdevProfileAuthStatus)
  )
}

/**
 * Whether this computer's bots wait on its NephDev sign-in: signed out, or signed in with a sign-in NephDev
 * Cloud refuses (its bots.list connector status), which only signing in again fixes.
 */
export function useNephdevCloudNeedsSignIn(): boolean {
  const signedOut = useNephdevCloudSignedOut(LOCAL_EXECUTION_HOST_ID)
  const connector = useBotHostConnectorStatus(LOCAL_EXECUTION_HOST_ID)
  return signedOut || nephdevCloudNeedsSignIn(connector)
}
