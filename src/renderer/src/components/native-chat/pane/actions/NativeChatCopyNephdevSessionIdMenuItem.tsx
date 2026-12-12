import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

export type CopyNephdevIdMenuItemCopy = {
  label: string
  tooltip: string
  copied: string
  failed: string
}

// Module level: React Compiler can't lower try/catch/finally inside a component.
async function copyNephdevId(
  resolveNephdevSessionId: () => Promise<string | null>,
  copy: CopyNephdevIdMenuItemCopy,
  onSettled: (() => void) | undefined
): Promise<void> {
  try {
    const nephdevSessionId = await resolveNephdevSessionId()
    if (nephdevSessionId) {
      await window.api.ui.writeClipboardText(nephdevSessionId)
      toast.success(copy.copied)
    } else {
      toast.error(copy.failed)
    }
  } catch {
    toast.error(copy.failed)
  } finally {
    onSettled?.()
  }
}

/** Copies an NephDev id the host resolves at click, `nephdev_session_id:<id>`; null resolves as a failure. */
export function CopyNephdevIdMenuItem({
  resolveNephdevSessionId,
  copy,
  onSettled
}: {
  resolveNephdevSessionId: () => Promise<string | null>
  copy: CopyNephdevIdMenuItemCopy
  onSettled?: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuItem onSelect={() => void copyNephdevId(resolveNephdevSessionId, copy, onSettled)}>
          <Copy />
          {copy.label}
        </DropdownMenuItem>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="max-w-[220px]">
        {copy.tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

/** Copies the chat's NephDev session ID from the host: `nephdev_session_id:<root>`, which `/clear` keeps. */
export function NativeChatCopyNephdevSessionIdMenuItem({
  resolveNephdevSessionId
}: {
  resolveNephdevSessionId: () => Promise<string | null>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CopyNephdevIdMenuItem
      resolveNephdevSessionId={resolveNephdevSessionId}
      copy={{
        label: t('components.native-chat.contextMenu.copyNephdevSessionId', 'Copy NephDev Session ID'),
        tooltip: t(
          'components.native-chat.contextMenu.nephdevSessionIdTooltip',
          "NephDev's ID for this chat, separate from the agent CLI's own session ID. Agents use it to refer to each other through NephDev."
        ),
        copied: t(
          'components.native-chat.contextMenu.nephdevSessionIdCopied',
          'NephDev session ID copied'
        ),
        failed: t(
          'components.native-chat.contextMenu.nephdevSessionIdCopyFailed',
          'Unable to copy NephDev session ID'
        )
      }}
    />
  )
}
