import { hostname } from 'node:os'
import type { NephdevSignInServer } from '../../shared/bots/host-nephdev-sign-in'

/** This host's name for its signed-out copy when it is a headless NephDev server (`nephdev serve`, nephdevd),
 *  as `nephdev auth login` names it; null on a computer with NephDev's window. */
export function nephdevSignInServer(runtime: { servesWithoutWindow(): boolean }): NephdevSignInServer {
  return runtime.servesWithoutWindow() ? hostname().slice(0, 256) : null
}
