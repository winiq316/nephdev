import { useState } from 'react'
import { Copy, ExternalLink, Globe } from 'lucide-react-native'
import { ActionSheetModal, type ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { openExternalLink } from '../../platform/external-links/external-link'
import { useClipboardWriter } from '../../platform/clipboard/clipboard'
import { triggerError } from '../../platform/haptics/haptics'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'

// Choices for a tapped web link: NephDev's browser on the host, the phone's browser, or the clipboard.
export function MobileLinkActionSheet(props: {
  url: string
  // Called once the sheet has slid away; the URL stays on screen until then.
  onClose: () => void
  // Absent where an NephDev browser tab cannot open (a host without streaming, or an older one in the Floating Workspace).
  openInNephdev?: (url: string) => void
}): React.JSX.Element {
  const { url, onClose, openInNephdev } = props
  const t = useMobileTranslation()
  const clipboard = useClipboardWriter()
  const [visible, setVisible] = useState(true)
  const [copied, setCopied] = useState(false)
  const actions: ActionSheetAction[] = []
  if (openInNephdev) {
    actions.push({
      id: 'openInNephdev',
      label: t('session.linkActionSheet.openInNephdev', 'Open in NephDev browser'),
      icon: Globe,
      closeBeforePress: true,
      onPress: () => openInNephdev(url)
    })
  }
  actions.push(
    {
      // The phone's default browser, whichever the person set.
      id: 'openInBrowser',
      label: t('session.linkActionSheet.openInBrowser', 'Open in system browser'),
      icon: ExternalLink,
      closeBeforePress: true,
      onPress: () => openExternalLink(url)
    },
    {
      id: 'copyLink',
      label: copied
        ? t('common.copied', 'Copied')
        : t('session.linkActionSheet.copyLink', 'Copy link'),
      icon: Copy,
      onPress: () => {
        void clipboard.writeText(url).then(
          () => setCopied(true),
          () => triggerError()
        )
      }
    }
  )
  return (
    <ActionSheetModal
      visible={visible}
      title={url}
      actions={actions}
      onClose={() => setVisible(false)}
      onAfterClose={onClose}
    />
  )
}
