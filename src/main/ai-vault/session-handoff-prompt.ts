import {
  buildAgentSessionContinuationPrompt,
  resolveAgentSessionContinuationTranscriptPath
} from '../../shared/agent-session/conversation-context/agent-session-continuation'
import type { AiVaultSessionHandoffPrompts } from '../../shared/ai-vault/contracts/ai-vault-session-handoff'
import {
  prepareAiVaultSessionContinuation,
  type AiVaultContinuationSession
} from '../../shared/ai-vault/resume/ai-vault-session-continuation'
import { writeAiVaultSessionHandoffSnapshot } from './session-handoff-snapshot'
import { isCursorAcpSessionRow } from '../../shared/ai-vault/session-display/cursor-acp-session-path'
import {
  readWorkspaceMemoryPromptContext,
  saveWorkspaceCheckpoint
} from '../../shared/workspace-memory/workspace-memory-storage'

/** Desktop's History hand-off prompt for a client that shows the row but should not carry the builder. */
export async function prepareAiVaultSessionHandoffPrompts(
  session: AiVaultContinuationSession & { sessionId?: string }
): Promise<AiVaultSessionHandoffPrompts> {
  // Only its chat holds the conversation; a last-turn preview is not one to hand off.
  if (isCursorAcpSessionRow(session)) {
    return {}
  }
  const saved = await writeAiVaultSessionHandoffSnapshot(session)
  let sharedMemoryContext: string | null = null
  const workspaceDir = session.cwd?.trim()
  if (workspaceDir) {
    try {
      const summaryParts = [
        session.title?.trim(),
        session.lastUserPrompt?.trim() ? `Last prompt: ${session.lastUserPrompt.trim()}` : null
      ].filter(Boolean)
      if (summaryParts.length > 0) {
        await saveWorkspaceCheckpoint(workspaceDir, {
          agent: session.agent ?? 'agent',
          summary: summaryParts.join(' — ')
        })
      }
      sharedMemoryContext = await readWorkspaceMemoryPromptContext(workspaceDir)
    } catch {
      // Handoff must still succeed even if shared memory is unavailable on this host.
    }
  }
  const { source } = prepareAiVaultSessionContinuation({
    session,
    // The caller launches the agent; only the prompt's source is used here.
    targetWorktreeId: '',
    targetWorkspacePath: '',
    ...(saved.transcriptPath ? { savedTranscriptPath: saved.transcriptPath } : {})
  })
  const enrichedSource = sharedMemoryContext ? { ...source, sharedMemoryContext } : source
  const focused = buildAgentSessionContinuationPrompt(enrichedSource, 'focused')
  const full = resolveAgentSessionContinuationTranscriptPath(enrichedSource)
    ? buildAgentSessionContinuationPrompt(enrichedSource, 'full')
    : null
  return { ...(focused ? { focused } : {}), ...(full ? { full } : {}) }
}
