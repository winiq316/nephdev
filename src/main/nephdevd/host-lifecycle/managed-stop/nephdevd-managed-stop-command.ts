// Exit 0 means JSON was printed; read its outcome. Exit 64 is invalid input, 1 is failure without exit proof.
import {
  NEPHDEVD_CANCEL_MANAGED_STOP_FLAG,
  NEPHDEVD_COMPLETE_MANAGED_STOP_FLAG,
  NEPHDEVD_MANAGED_STOP_REQUEST_FILE_FLAG,
  NephdevdManagedStopRequestSchema,
  type NephdevdManagedStopCancellation,
  type NephdevdManagedStopCompletion,
  type NephdevdManagedStopRequest
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import { cancelNephdevdManagedStop } from './nephdevd-managed-stop-cancellation'
import { readNephdevdCompletedStopReceipt } from './nephdevd-completed-stop-receipt'
import { readNephdevdManagedStopRequest } from './nephdevd-managed-stop-request'
import { ZodError } from 'zod'
import {
  completeNephdevdManagedStop,
  type NephdevdManagedStopCompletionOptions
} from './nephdevd-managed-stop-completion'

export async function runNephdevdManagedStopCommand(
  argv: readonly string[],
  options: NephdevdManagedStopCompletionOptions = {}
): Promise<NephdevdManagedStopCompletion> {
  const request = parseRequestArgument(argv, NEPHDEVD_COMPLETE_MANAGED_STOP_FLAG)
  const verdict = await completeNephdevdManagedStop(request, options)
  const retirement =
    verdict === 'exited' && request.retireIdleDaemon
      ? readNephdevdCompletedStopReceipt(request)?.retirement
      : undefined
  const completion: NephdevdManagedStopCompletion = {
    ...request,
    kind: 'nephdevd_managed_stop_completion',
    verdict,
    receiptPersisted: verdict === 'exited',
    ...(retirement ? { retirement } : {})
  }
  process.stdout.write(`${JSON.stringify(completion)}\n`)
  return completion
}

export function runNephdevdManagedStopCancelCommand(
  argv: readonly string[]
): NephdevdManagedStopCancellation {
  const request = parseRequestArgument(argv, NEPHDEVD_CANCEL_MANAGED_STOP_FLAG)
  const cancellation: NephdevdManagedStopCancellation = {
    ...request,
    kind: 'nephdevd_managed_stop_cancellation',
    outcome: cancelNephdevdManagedStop(request)
  }
  process.stdout.write(`${JSON.stringify(cancellation)}\n`)
  return cancellation
}

function parseRequestArgument(argv: readonly string[], flag: string): NephdevdManagedStopRequest {
  if (argv[0] !== flag) {
    throw new Error('nephdevd_managed_stop_invalid_arguments')
  }
  if (argv[1] === NEPHDEVD_MANAGED_STOP_REQUEST_FILE_FLAG) {
    if (argv.length !== 3 || !argv[2]) {
      throw new Error('nephdevd_managed_stop_invalid_arguments')
    }
    return readNephdevdManagedStopRequest(argv[2])
  }
  if (argv.length !== 2 || !argv[1]) {
    throw new Error('nephdevd_managed_stop_invalid_arguments')
  }
  return NephdevdManagedStopRequestSchema.parse(JSON.parse(argv[1]))
}

export const NEPHDEVD_MANAGED_STOP_EXIT_VERDICT = 0
export const NEPHDEVD_MANAGED_STOP_EXIT_FAILED = 1
export const NEPHDEVD_MANAGED_STOP_EXIT_USAGE = 64

export async function runNephdevdManagedStopCommandAndExit(argv: readonly string[]): Promise<void> {
  let code = NEPHDEVD_MANAGED_STOP_EXIT_VERDICT
  try {
    if (argv[0] === NEPHDEVD_CANCEL_MANAGED_STOP_FLAG) {
      runNephdevdManagedStopCancelCommand(argv)
    } else {
      await runNephdevdManagedStopCommand(argv)
    }
  } catch (error) {
    console.error('nephdevd: managed stop failed:', error)
    code =
      error instanceof ZodError ||
      error instanceof SyntaxError ||
      (error instanceof Error && error.message === 'nephdevd_managed_stop_invalid_arguments')
        ? NEPHDEVD_MANAGED_STOP_EXIT_USAGE
        : NEPHDEVD_MANAGED_STOP_EXIT_FAILED
  }
  // Drain stdout before exit: callers read the result to EOF.
  process.stdout.write('', () => process.exit(code))
}
