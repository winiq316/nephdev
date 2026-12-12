import process from 'node:process'
import {
  isNephdevInternalChildName,
  NEPHDEV_INTERNAL_CHILD_FLAG
} from '../../../src/shared/runtime/nephdevd-internal-child'

async function runCli(args: readonly string[]): Promise<void> {
  process.argv = [process.argv[0] ?? process.execPath, process.execPath, ...args]
  const cliCwd =
    typeof process.env.NEPHDEV_CLI_CWD === 'string' && process.env.NEPHDEV_CLI_CWD.length > 0
      ? process.env.NEPHDEV_CLI_CWD
      : process.cwd()
  if (args[0] === 'mcp' && args[1] === 'stdio-bridge') {
    const { main } = await import('../../../src/cli/index')
    await main([...args], cliCwd)
    return
  }
  await import('../../../src/cli/runtime/app-launch/packaged-cli-interpreter')
  const { runCliExecutable } = await import('../../../src/cli/cli-main')
  await runCliExecutable([...args], cliCwd)
}

async function bootDesktopBunAotRuntime(): Promise<void> {
  if (process.argv[2] === NEPHDEV_INTERNAL_CHILD_FLAG) {
    const childName = process.argv[3] ?? ''
    const remainingArgs = process.argv.slice(4)
    if (!isNephdevInternalChildName(childName)) {
      process.stderr.write(`Unknown internal NephDev child target: ${childName}\n`)
      process.exit(1)
    }
    if (childName === 'cli') {
      await runCli(remainingArgs)
      return
    }
    const { dispatchNephdevdInternalMainChild } =
      await import('../nephdevd-distribution/server-bundle/nephdevd-internal-child-dispatch')
    await dispatchNephdevdInternalMainChild(childName, remainingArgs)
    return
  }

  // Default mode: act directly as the `nephdev` CLI binary.
  await runCli(process.argv.slice(2))
}

void bootDesktopBunAotRuntime().catch((error: unknown) => {
  console.error('[nephdev-runtime] Fatal startup error:', error)
  process.exit(1)
})
