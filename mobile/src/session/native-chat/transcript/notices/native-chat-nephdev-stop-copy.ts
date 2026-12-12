import type { NativeChatNephdevStopSay } from '../../../../../../src/shared/native-chat/transcript/continuation/native-chat-nephdev-stop-words'
import type { Translate } from '../../../../i18n/mobile-i18n'

export function nativeChatNephdevStopSay(t: Translate): NativeChatNephdevStopSay {
  return (id, machine) => {
    const copy = {
      update: () =>
        t(
          'chat.nephdevStop.update',
          'NephDev on {{machine}} restarted for an update while this response was in progress.',
          { machine }
        ),
      quit: () =>
        t(
          'chat.nephdevStop.quit',
          'NephDev on {{machine}} was closed while this response was in progress.',
          { machine }
        ),
      crash: () =>
        t(
          'chat.nephdevStop.crash',
          'NephDev on {{machine}} stopped unexpectedly while this response was in progress.',
          { machine }
        ),
      reboot: () =>
        t('chat.nephdevStop.reboot', '{{machine}} restarted while this response was in progress.', {
          machine
        }),
      rebootUnnamed: () =>
        t(
          'chat.nephdevStop.rebootUnnamed',
          'The remote server restarted while this response was in progress.'
        ),
      remote: () =>
        t(
          'chat.nephdevStop.remote',
          'NephDev on {{machine}} stopped while this response was in progress.',
          { machine }
        ),
      canContinue: () => t('chat.nephdevStop.canContinue', 'You can continue in this conversation.'),
      unnamedServer: () => t('chat.nephdevStop.unnamedServer', 'the remote server')
    }
    return copy[id]()
  }
}
