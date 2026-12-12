import {
  NEPHDEVD_BUILD_TARGET_FILENAME,
  NEPHDEVD_LAUNCHER_FILENAME,
  NEPHDEVD_SERVER_ENTRY_FILENAME,
  NEPHDEVD_NODE_RUNTIME_DIR_PREFIX,
  NEPHDEVD_NODE_RUNTIME_MARKER_FILENAME,
  NEPHDEVD_NODE_RUNTIME_POSIX_EXECUTABLE,
  NEPHDEVD_RUNTIMES_DIRNAME,
  nephdevdBunRuntimeFilename
} from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import { NEPHDEVD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-executable'
import { assertPosixNephdevdHost } from './nephdevd-remote-host-support'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

// Assign the long slot path once to reduce command size on the wire.
function assignNephdevdSlot(directory: string): string {
  return `nephdevd_slot=${quotePosixShell(directory.replace(/\/+$/, ''))}; `
}

// Rollback must still accept legacy single-entry slots; standalone binaries need no script entry.
export function selectNephdevdSlotEntryCommand(host: RemoteHostPlatform, directory: string): string {
  assertPosixNephdevdHost(host)
  const standalone = `"$nephdevd_slot"/${quotePosixShell(NEPHDEVD_STANDALONE_POSIX_EXECUTABLE)}`
  const server = `"$nephdevd_slot"/${quotePosixShell(NEPHDEVD_SERVER_ENTRY_FILENAME)}`
  const launcher = `"$nephdevd_slot"/${quotePosixShell(NEPHDEVD_LAUNCHER_FILENAME)}`
  return (
    `${assignNephdevdSlot(directory)}` +
    `if [ -x ${standalone} ]; then nephdevd_entry=; ` +
    `elif [ -f ${server} ]; then nephdevd_entry=${server}; else nephdevd_entry=${launcher}; fi`
  )
}

/** Set $nephdevd_runtime or exit 78; callers decide what an absent marker means. */
export function nephdevdNodeSlotRuntimeCommand(host: RemoteHostPlatform, directory: string): string {
  assertPosixNephdevdHost(host)
  const nodeMarker = `"$nephdevd_slot"/${quotePosixShell(NEPHDEVD_NODE_RUNTIME_MARKER_FILENAME)}`
  const nodeRuntimePrefix = `"\${nephdevd_slot%/*}"/${quotePosixShell(
    `${NEPHDEVD_RUNTIMES_DIRNAME}/${NEPHDEVD_NODE_RUNTIME_DIR_PREFIX}`
  )}`
  const nodeExecutable = quotePosixShell(`/${NEPHDEVD_NODE_RUNTIME_POSIX_EXECUTABLE}`)
  return (
    `${assignNephdevdSlot(directory)}nephdevd_node_sha=$(cat ${nodeMarker}) || exit 78; ` +
    // The digest becomes a path segment; reject non-SHA256 values.
    // Leading ( keeps the case pattern parseable inside command substitution.
    'case "$nephdevd_node_sha" in ("" | *[!0-9a-f]*) exit 78;; esac; ' +
    '[ "${#nephdevd_node_sha}" -eq 64 ] || exit 78; ' +
    `nephdevd_runtime=${nodeRuntimePrefix}"$nephdevd_node_sha"${nodeExecutable}; ` +
    '[ -x "$nephdevd_runtime" ] || exit 78; '
  )
}

/** Keeps address space small under RLIMIT_AS: undici's WASM memory otherwise reserves 4-9 GiB (#37538).
 * Caps any WASM memory in nephdevd at 64 MiB. Pinned Node only: older host Node rejects the flag. */
const NEPHDEVD_PINNED_NODE_FLAGS = '--disable-wasm-trap-handler --wasm-max-mem-pages=1024'

/** Also sets $nephdevd_runtime_flags. Legacy host Node fallback must never hide an incomplete Node or Bun slot. */
export function selectNephdevdSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string,
  legacyNodePath: string
): string {
  assertPosixNephdevdHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, NEPHDEVD_STANDALONE_POSIX_EXECUTABLE)
  )
  const nodeMarker = quotePosixShell(
    joinRemotePath(host, directory, NEPHDEVD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const runtime = quotePosixShell(joinRemotePath(host, directory, nephdevdBunRuntimeFilename(host.os)))
  const target = quotePosixShell(joinRemotePath(host, directory, NEPHDEVD_BUILD_TARGET_FILENAME))
  return (
    // One compound command: launch chains it with && after cd.
    `if [ -x ${standalone} ]; then nephdevd_runtime=${standalone}; nephdevd_runtime_flags=; ` +
    `elif [ -e ${nodeMarker} ]; then ${nephdevdNodeSlotRuntimeCommand(host, directory)}` +
    `nephdevd_runtime_flags=${quotePosixShell(NEPHDEVD_PINNED_NODE_FLAGS)}; ` +
    `elif [ -e ${target} ] || [ -e ${runtime} ]; then ` +
    `[ -x ${runtime} ] || exit 78; nephdevd_runtime=${runtime}; nephdevd_runtime_flags=; ` +
    `else nephdevd_runtime=${quotePosixShell(legacyNodePath)}; nephdevd_runtime_flags=; fi`
  )
}
