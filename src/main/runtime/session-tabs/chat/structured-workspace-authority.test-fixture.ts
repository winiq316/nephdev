import type { NephdevRuntimeService } from '../../nephdev-runtime'

export const availableRevealWorkspace: NephdevRuntimeService['prepareStructuredAgentSessionRevealWorkspace'] =
  async () => ({
    current: () => true,
    check: () => {},
    release: Object.assign(() => {}, { isCurrent: () => true })
  })
