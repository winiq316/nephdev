import process from 'node:process'
import {
  isNephdevInternalChildName,
  NEPHDEV_INTERNAL_CHILD_FLAG
} from '../../../../src/shared/runtime/nephdevd-internal-child'

async function bootNephdevdBunBinary(): Promise<void> {
  if (process.argv[2] === NEPHDEV_INTERNAL_CHILD_FLAG) {
    const childName = process.argv[3] ?? ''
    const remainingArgs = process.argv.slice(4)
    if (!isNephdevInternalChildName(childName)) {
      process.stderr.write(`Unknown internal NephDev child target: ${childName}\n`)
      process.exit(1)
    }
    if (childName === 'cli') {
      process.argv = [process.argv[0] ?? process.execPath, process.execPath, ...remainingArgs]
      const cliCwd =
        typeof process.env.NEPHDEV_CLI_CWD === 'string' && process.env.NEPHDEV_CLI_CWD.length > 0
          ? process.env.NEPHDEV_CLI_CWD
          : process.cwd()
      if (remainingArgs[0] === 'mcp' && remainingArgs[1] === 'stdio-bridge') {
        const { main } = await import('../../../../src/cli/index')
        await main(remainingArgs, cliCwd)
      } else {
        await import('../../../../src/cli/runtime/app-launch/packaged-cli-interpreter')
        const { runCliExecutable } = await import('../../../../src/cli/cli-main')
        await runCliExecutable(remainingArgs, cliCwd)
      }
      return
    }
    const { dispatchNephdevdInternalMainChild } = await import('./nephdevd-internal-child-dispatch')
    await dispatchNephdevdInternalMainChild(childName, remainingArgs)
    return
  }

  await import('../../../../src/main/nephdevd/main')
}

void bootNephdevdBunBinary().catch((error: unknown) => {
  console.error('[nephdevd-bun] Fatal startup error:', error)
  process.exit(1)
})
