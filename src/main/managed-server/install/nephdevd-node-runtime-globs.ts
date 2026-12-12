import {
  NEPHDEVD_NODE_RUNTIME_DIR_PREFIX,
  NEPHDEVD_NODE_RUNTIME_POSIX_EXECUTABLE,
  NEPHDEVD_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import { NEPHDEVD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { NEPHDEVD_MACHINE_HOMES_DIRNAME } from '../host-state/nephdevd-machine-home'

/** POSIX shell glob words for nephdevd's pinned Node runtimes; machine homes may hold other architectures, so callers must self-test each match. */
export function nephdevdPosixNodeRuntimeGlobs(): [string, string] {
  const store = `${RELAY_REMOTE_DIR}/${NEPHDEVD_RUNTIMES_DIRNAME}/${NEPHDEVD_NODE_RUNTIME_DIR_PREFIX}`
  const executable = `/${NEPHDEVD_NODE_RUNTIME_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${NEPHDEVD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(store)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(store)}*${quotePosixShell(executable)}`
  ]
}

/** POSIX shell glob words for installed standalone Bun `nephdevd` slots (used by stdio bridge when no Node store is present). */
export function nephdevdPosixStandaloneBinaryGlobs(): [string, string] {
  const base = `${RELAY_REMOTE_DIR}/`
  const executable = `/${NEPHDEVD_STANDALONE_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${NEPHDEVD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(base)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(base)}*${quotePosixShell(executable)}`
  ]
}
