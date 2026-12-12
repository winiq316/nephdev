import type {
  AiVaultAgent,
  AiVaultScanIssue,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { extractString } from '../../../../shared/text/trimmed-string'
import { splitWorktreeIdForFilesystem } from '../../../../shared/worktree/id'
import type { TranscriptMessage } from '../../transcripts/session-transcript-consumers'

export type NephdevJournalDiscoveryRow = {
  sessionId: string
  nativeId: string | null
  agent: AiVaultAgent
  cwd: string | null
  mtimeMs: number
  lastSequence: number
}

export type NephdevJournalDiscoverValue = {
  rows: NephdevJournalDiscoveryRow[]
  issues: AiVaultScanIssue[]
}

export type NephdevJournalCaptureValue = {
  session: AiVaultSession | null
  messages: TranscriptMessage[]
}

export type NephdevJournalDiscoverRequest = {
  id: number
  kind: 'nephdevJournalDiscover'
  dbPath: string
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type NephdevJournalParseRequest = {
  id: number
  kind: 'nephdevJournalParse'
  dbPath: string
  nephdevSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type NephdevJournalCaptureRequest = {
  id: number
  kind: 'nephdevJournalCapture'
  dbPath: string
  nephdevSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type NephdevJournalSqliteRequest =
  | NephdevJournalDiscoverRequest
  | NephdevJournalParseRequest
  | NephdevJournalCaptureRequest

export type NephdevJournalSqliteResponse =
  | {
      id: number
      ok: true
      kind: 'nephdevJournalDiscover'
      value: NephdevJournalDiscoverValue
      maxSnapshotMs?: number
    }
  | {
      id: number
      ok: true
      kind: 'nephdevJournalParse'
      value: AiVaultSession | null
      maxSnapshotMs?: number
    }
  | {
      id: number
      ok: true
      kind: 'nephdevJournalCapture'
      value: NephdevJournalCaptureValue
      maxSnapshotMs?: number
    }
  | { id: number; ok: false; error: string; maxSnapshotMs?: number }

export function isNephdevJournalSqliteRequest(request: {
  kind: string
}): request is NephdevJournalSqliteRequest {
  return (
    request.kind === 'nephdevJournalDiscover' ||
    request.kind === 'nephdevJournalParse' ||
    request.kind === 'nephdevJournalCapture'
  )
}

export function resolveNephdevJournalRecordCwd(
  launchDirectory: string | null,
  workspaceId: string | null,
  workspaceKind: string | null,
  folderWorkspacePathsById?: Readonly<Record<string, string>>
): string | null {
  if (launchDirectory) {
    return launchDirectory
  }
  if (!workspaceId) {
    return null
  }
  if (workspaceKind === 'folder') {
    return extractString(folderWorkspacePathsById?.[workspaceId])
  }
  return splitWorktreeIdForFilesystem(workspaceId)?.worktreePath ?? null
}
