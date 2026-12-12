import type { z } from 'zod'
import { defineMethod } from '../../core'
import type { NephdevRuntimeService } from '../../../nephdev-runtime'
import {
  NEPHDEVD_TERMINAL_CENSUS_METHOD,
  NephdevdTerminalCensusParamsSchema,
  type NephdevdTerminalCensus
} from '../../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'

const UNVERIFIABLE: NephdevdTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null
}

export const NEPHDEVD_TERMINAL_CENSUS_METHODS = [
  defineMethod({
    name: NEPHDEVD_TERMINAL_CENSUS_METHOD,
    permission: 'host-admin',
    share: 'not-shared',
    params: NephdevdTerminalCensusParamsSchema,
    handler: async (params, { runtime }) => {
      if (params.closeAdmissionForMs === undefined) {
        return withChatSessions(await countTerminals(params, runtime))
      }
      // Before counting: a terminal admitted after the count would die with the stop, uncounted.
      const drained = await runtime.terminalUpdateAdmission.closeAndCount(
        { durationMs: params.closeAdmissionForMs, fenceId: params.admissionFenceId },
        async () => withChatSessions(await countTerminals(params, runtime))
      )
      return drained.settled
        ? { ...drained.value, admissionClosedUntil: drained.closedUntil }
        : { ...UNVERIFIABLE, inProcessSessions: null, admissionClosedUntil: drained.closedUntil }
    }
  })
]

/** Chats are not terminals, but their providers run inside nephdevd and end with its stop. */
function withChatSessions(census: NephdevdTerminalCensus): NephdevdTerminalCensus {
  let chatSessions: number | null
  try {
    chatSessions = getStructuredAgentSessionHost()?.chatSessionCount() ?? 0
  } catch {
    chatSessions = null
  }
  return { ...census, chatSessions }
}

async function countTerminals(
  params: z.infer<typeof NephdevdTerminalCensusParamsSchema>,
  runtime: Pick<NephdevRuntimeService, 'releaseFinishedAutomationRunTerminals'>
): Promise<NephdevdTerminalCensus> {
  // Import lazily: daemon modules install xterm's global window and must not contaminate every dispatcher process.
  const { collectNephdevdTerminalCensus } =
    await import('../../../../nephdevd/diagnostics/nephdevd-terminal-census')
  if (!params.releaseFinishedAutomationTerminals) {
    return collectNephdevdTerminalCensus(params.activatedAt)
  }
  const before = await collectNephdevdTerminalCensus(params.activatedAt)
  const released = await runtime.releaseFinishedAutomationRunTerminals()
  return settledCensus(
    () => collectNephdevdTerminalCensus(params.activatedAt),
    before.liveSessions === null ? null : before.liveSessions - released
  )
}

/** Closed sessions leave the daemon a moment after the close; wait briefly for the count to drop. */
async function settledCensus(
  collect: () => Promise<NephdevdTerminalCensus>,
  expectedAtMost: number | null
): Promise<NephdevdTerminalCensus> {
  let census = await collect()
  for (let attempt = 0; attempt < 15 && expectedAtMost !== null; attempt += 1) {
    if (census.liveSessions === null || census.liveSessions <= expectedAtMost) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
    census = await collect()
  }
  return census
}
