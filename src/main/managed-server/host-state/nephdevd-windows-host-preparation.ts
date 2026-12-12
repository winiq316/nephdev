// Stage pinned Node and a content-addressed host script so Windows operations share verified bytes without replacing running clients' code.
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { ensureRemoteNephdevdNodeRuntime } from '../install/nephdevd-remote-node-runtime'
import {
  installNephdevdWindowsHostScript,
  nephdevdRemoteBaseDir
} from '../install/nephdevd-remote-windows-node'
import { materializeNodeRuntimeArchive } from '../../node-runtime/pinned-runtime-materializer'
import type { NephdevdHostTransport } from '../install/nephdevd-host-transport'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

export async function prepareWindowsNephdevdHost(options: {
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  serverTarget: NodeRuntimeTarget
  signal?: AbortSignal
}): Promise<void> {
  const baseDir = nephdevdRemoteBaseDir(options.host, options.remoteHome)
  await ensureRemoteNephdevdNodeRuntime({
    conn: options.conn,
    host: options.host,
    // The runtime store is a sibling of slots; only this synthetic slot's parent is used.
    slotDir: joinRemotePath(options.host, baseDir, 'nephdevd-host'),
    target: options.serverTarget,
    archivePath: () =>
      materializeNodeRuntimeArchive(
        options.serverTarget,
        join(getAppEnvironment().getPath('userData'), 'nephdevd-artifacts'),
        { signal: options.signal }
      ),
    signal: options.signal
  })
  await installNephdevdWindowsHostScript(options, baseDir)
}
