export const DELETE_OLD_NEPHDEV_CHATS_REPLY_MS = 10 * 60_000

export type OldNephdevChatsPreview = {
  previewId: string
  chats: number
  bytes: number
  expiresAt: number
}

export type OldNephdevChatsDeletion =
  | { status: 'done'; deleted: number; bytes: number; left: number }
  | { status: 'not-checked'; left: number }
  | { status: 'expired' | 'failed' | 'setting-unknown' | 'still-deleting' | 'reply-unknown' }
