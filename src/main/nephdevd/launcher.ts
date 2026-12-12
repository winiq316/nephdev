import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { NEPHDEVD_SERVER_ENTRY_FILENAME } from '../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import {
  assertNephdevdServerRuntime,
  handoffToBundledNephdevd
} from './runtime-launch/nephdevd-bundled-runtime'
import { NEPHDEVD_EXIT_CONFIGURATION } from './serve-startup/nephdevd-configuration-exit'
import { enableManagedNephdevdCompileCache } from './runtime-launch/nephdevd-compile-cache'

declare const NEPHDEVD_SERVER_SHA256: string

let loadServer: (() => void) | undefined

try {
  if (!handoffToBundledNephdevd()) {
    assertNephdevdServerRuntime()
    const entry = realpathSync(process.argv[1] ?? __filename)
    const server = join(dirname(entry), NEPHDEVD_SERVER_ENTRY_FILENAME)
    if (createHash('sha256').update(readFileSync(server)).digest('hex') !== NEPHDEVD_SERVER_SHA256) {
      throw new Error('The NephDev server does not match its launcher')
    }
    loadServer = () => {
      enableManagedNephdevdCompileCache(dirname(entry))
      createRequire(entry)(server)
    }
  }
} catch (error) {
  console.error('nephdevd: failed to launch:', error)
  process.exit(NEPHDEVD_EXIT_CONFIGURATION)
}

loadServer?.()
