import type {
  AiVaultScanIssue,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { aiVaultScanIssueText } from '../../../../shared/ai-vault/scanning/ai-vault-scan-issue-copy'
import { errorMessage } from '../../../../shared/errors/error-message'
import { locateForeignSqliteReaderEntry } from '../../../foreign-sqlite-readers/foreign-sqlite-reader-entry-path'
import {
  recordLongJournalReadSnapshot,
  type JournalReadSnapshotOwner
} from '../../../native-chat/agent-session-journal/journal-read-snapshot-span'
import { WorkerThreadRequestQueue } from '../../../worker-threads/worker-thread-request-queue'
import { spawnWorkerThread } from '../../../worker-threads/worker-thread-spawn'
import type { WorkerThreadFactory } from '../../../worker-threads/worker-thread-transport'
import { parseOpenCodeSqliteCaptureValue } from '../opencode/reader-transport/session-scanner-opencode-sqlite-worker-response'
import type {
  NephdevJournalCaptureValue,
  NephdevJournalDiscoveryRow,
  NephdevJournalSqliteRequest,
  NephdevJournalSqliteResponse
} from './nephdev-journal-sqlite-protocol'

const DISCOVER_TIMEOUT_MS = 30_000
const PARSE_TIMEOUT_MS = 15_000
const CAPTURE_TIMEOUT_MS = 30_000
const IDLE_TEARDOWN_MS = 30_000
const MAX_CONSECUTIVE_DEATHS = 3

class NephdevJournalWorkerUnavailableError extends Error {}

export class NephdevJournalSqliteWorkerClient {
  private readonly requests: WorkerThreadRequestQueue<
    NephdevJournalSqliteRequest,
    NephdevJournalSqliteResponse
  >

  constructor(options: {
    workerFactory: WorkerThreadFactory
    log?: (message: string) => void
    idleTeardownMs?: number
  }) {
    const log = options.log ?? ((message: string) => console.warn(message))
    this.requests = new WorkerThreadRequestQueue({
      factory: options.workerFactory,
      idleTeardownMs: options.idleTeardownMs ?? IDLE_TEARDOWN_MS,
      queueCap: {
        maxQueuedCalls: 64,
        describeFull: () => 'NephDev journal SQLite reader queue is full.'
      },
      maxConsecutiveDeaths: MAX_CONSECUTIVE_DEATHS,
      createUnavailableError: (message) => new NephdevJournalWorkerUnavailableError(message),
      describeTimeout: (ms) => `NephDev journal SQLite worker timed out after ${ms}ms`,
      describeExit: (code) => `NephDev journal SQLite worker exited with code ${code}`,
      describeCrashLoop: (lastError) =>
        `NephDev journal SQLite worker crashed repeatedly; skipping remaining sessions (${lastError})`,
      onUnavailable: (err) =>
        log(
          `NephDev journal SQLite worker unavailable; skipping journal history. ${errorMessage(err)}`
        )
    })
  }

  async discover(args: {
    dbPath: string
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    issues: AiVaultScanIssue[]
    signal?: AbortSignal
  }): Promise<NephdevJournalDiscoveryRow[]> {
    try {
      const response = await this.dispatch(
        (id) => ({
          id,
          kind: 'nephdevJournalDiscover',
          dbPath: args.dbPath,
          ...(args.folderWorkspacePathsById
            ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
            : {})
        }),
        DISCOVER_TIMEOUT_MS,
        args.signal
      )
      if (response.kind !== 'nephdevJournalDiscover') {
        throw new Error('Unexpected NephDev journal discover response.')
      }
      args.issues.push(...response.value.issues)
      return response.value.rows
    } catch (err) {
      if (args.signal?.aborted) {
        throw err
      }
      args.issues.push({
        agent: 'devin',
        kind: 'scope',
        path: args.dbPath,
        ...(err instanceof NephdevJournalWorkerUnavailableError
          ? aiVaultScanIssueText('nephdevJournalScannerUnavailable')
          : aiVaultScanIssueText('nephdevJournalScanIncomplete', { detail: errorMessage(err) }))
      })
      return []
    }
  }

  async parse(args: {
    dbPath: string
    nephdevSessionId: string
    platform: NodeJS.Platform
    fullFirstUserPrompt?: boolean
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    signal?: AbortSignal
  }): Promise<AiVaultSession | null> {
    const response = await this.dispatch(
      (id) => ({
        id,
        kind: 'nephdevJournalParse',
        dbPath: args.dbPath,
        nephdevSessionId: args.nephdevSessionId,
        platform: args.platform,
        ...(args.fullFirstUserPrompt ? { fullFirstUserPrompt: true } : {}),
        ...(args.folderWorkspacePathsById
          ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
          : {})
      }),
      PARSE_TIMEOUT_MS,
      args.signal
    )
    if (response.kind !== 'nephdevJournalParse') {
      throw new Error('Unexpected NephDev journal parse response.')
    }
    return response.value
  }

  async capture(args: {
    dbPath: string
    nephdevSessionId: string
    platform: NodeJS.Platform
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    signal?: AbortSignal
  }): Promise<NephdevJournalCaptureValue> {
    const response = await this.dispatch(
      (id) => ({
        id,
        kind: 'nephdevJournalCapture',
        dbPath: args.dbPath,
        nephdevSessionId: args.nephdevSessionId,
        platform: args.platform,
        ...(args.folderWorkspacePathsById
          ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
          : {})
      }),
      CAPTURE_TIMEOUT_MS,
      args.signal
    )
    if (response.kind !== 'nephdevJournalCapture') {
      throw new Error('Unexpected NephDev journal capture response.')
    }
    return parseOpenCodeSqliteCaptureValue(response.value)
  }

  dispose(): void {
    this.requests.dispose()
  }

  private async dispatch(
    buildRequest: (id: number) => NephdevJournalSqliteRequest,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<Extract<NephdevJournalSqliteResponse, { ok: true }>> {
    let requestKind: NephdevJournalSqliteRequest['kind'] = 'nephdevJournalDiscover'
    const response = await this.requests.dispatch(
      (id) => {
        const request = buildRequest(id)
        requestKind = request.kind
        return request
      },
      timeoutMs,
      signal
    )
    if (response.maxSnapshotMs !== undefined) {
      const owner: JournalReadSnapshotOwner =
        requestKind === 'nephdevJournalDiscover'
          ? 'ai-vault-discover'
          : requestKind === 'nephdevJournalParse'
            ? 'ai-vault-parse'
            : 'ai-vault-capture'
      recordLongJournalReadSnapshot(owner, response.maxSnapshotMs, requestKind)
    }
    if (!response.ok) {
      throw new Error(response.error)
    }
    return response
  }
}

let sharedClient: Promise<NephdevJournalSqliteWorkerClient> | null = null
let reportedMissingBundle = false

export function getNephdevJournalSqliteClient(): Promise<NephdevJournalSqliteWorkerClient> {
  if (sharedClient) {
    return sharedClient
  }
  const pending = locateForeignSqliteReaderEntry(__dirname).then((workerPath) => {
    if (!workerPath && sharedClient === pending) {
      sharedClient = null
    }
    if (workerPath) {
      reportedMissingBundle = false
    }
    return new NephdevJournalSqliteWorkerClient({
      ...(workerPath ? {} : { log: reportMissingBundleOnce }),
      workerFactory: () => {
        if (!workerPath) {
          throw new Error(`NephDev journal SQLite worker entry not found under ${__dirname}`)
        }
        return spawnWorkerThread(workerPath, { name: 'nephdev-foreign-sqlite-reader' })
      }
    })
  })
  sharedClient = pending
  return pending
}

function reportMissingBundleOnce(message: string): void {
  if (!reportedMissingBundle) {
    reportedMissingBundle = true
    console.warn(message)
  }
}

export async function discoverNephdevJournalRowsViaWorker(args: {
  dbPath: string
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  issues: AiVaultScanIssue[]
  signal?: AbortSignal
}): Promise<NephdevJournalDiscoveryRow[]> {
  return (await getNephdevJournalSqliteClient()).discover(args)
}

export async function parseNephdevJournalSessionViaWorker(args: {
  dbPath: string
  nephdevSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  signal?: AbortSignal
}): Promise<AiVaultSession | null> {
  return (await getNephdevJournalSqliteClient()).parse(args)
}

export async function captureNephdevJournalSessionViaWorker(args: {
  dbPath: string
  nephdevSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  signal?: AbortSignal
}): Promise<NephdevJournalCaptureValue> {
  return (await getNephdevJournalSqliteClient()).capture(args)
}
