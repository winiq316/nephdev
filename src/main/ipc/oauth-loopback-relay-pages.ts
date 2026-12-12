import type { OauthLoopbackOutcome } from '../../shared/oauth-loopback-ipc'
import { translateMain } from '../i18n/main-i18n'
import { nephdevCallbackOutcome } from '../nephdev-profiles/cloud-auth/profile-cloud-callback-page'

export const oauthLoopbackOutcomeHtml = ({ ok, heading, line }: OauthLoopbackOutcome): string =>
  nephdevCallbackOutcome({
    ok,
    heading:
      heading ??
      (ok
        ? translateMain('bots.toolApp.signedIn', 'Signed in')
        : translateMain('auth.callback.couldNotSignIn', 'Couldn’t sign in')),
    line:
      line ??
      (ok
        ? translateMain(
            'auth.callback.closeTabReturnNephdev',
            'You can close this tab and return to NephDev.'
          )
        : translateMain('auth.callback.returnAndTryAgain', 'Return to NephDev and try again.'))
  })

export const oauthLoopbackHoldPendingHtml = (): string =>
  nephdevCallbackOutcome({
    ok: null,
    heading: translateMain('auth.callback.finishingInNephdev', 'Finishing in NephDev'),
    line: translateMain(
      'auth.callback.checkInNephdev',
      'Return to NephDev to check whether sign-in completed.'
    )
  })

export const oauthLoopbackStrayMessage = (): string =>
  translateMain('auth.callback.nothingToFinish', 'Nothing to finish here. Return to NephDev.')
