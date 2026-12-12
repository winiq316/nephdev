import { translate } from '@/i18n/i18n'
import {
  NATIVE_CHAT_NEPHDEV_STOP_COPY as COPY,
  type NativeChatNephdevStopCopyId,
  type NativeChatNephdevStopSay
} from '../../../../../../shared/native-chat/transcript/continuation/native-chat-nephdev-stop-words'

const PIECES: Record<NativeChatNephdevStopCopyId, (machine: string | undefined) => string> = {
  update: (machine) =>
    translate('components.native-chat.notices.nephdevStopUpdate', COPY.update, { machine }),
  quit: (machine) =>
    translate('components.native-chat.notices.nephdevStopQuit', COPY.quit, { machine }),
  crash: (machine) =>
    translate('components.native-chat.notices.nephdevStopCrash', COPY.crash, { machine }),
  reboot: (machine) =>
    translate('components.native-chat.notices.nephdevStopReboot', COPY.reboot, { machine }),
  rebootUnnamed: () =>
    translate('components.native-chat.notices.nephdevStopRebootUnnamed', COPY.rebootUnnamed),
  remote: (machine) =>
    translate('components.native-chat.notices.nephdevStopRemote', COPY.remote, { machine }),
  canContinue: () =>
    translate('components.native-chat.notices.nephdevStopCanContinue', COPY.canContinue),
  unnamedServer: () =>
    translate('components.native-chat.notices.nephdevStopUnnamedServer', COPY.unnamedServer)
}

export const sayNativeChatNephdevStopTranslated: NativeChatNephdevStopSay = (id, machine) =>
  PIECES[id](machine)
