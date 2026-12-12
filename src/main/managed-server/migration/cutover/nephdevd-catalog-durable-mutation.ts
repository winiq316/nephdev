import type { NephdevdMigrationCatalogState } from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'

export async function resolveDurableNephdevdCatalogMutation(
  mutate: () => Promise<NephdevdMigrationCatalogState>,
  read: () => Promise<NephdevdMigrationCatalogState>,
  accepted: (state: NephdevdMigrationCatalogState) => boolean
) {
  try {
    return await mutate()
  } catch (mutationError) {
    let observed: NephdevdMigrationCatalogState
    try {
      observed = await read()
    } catch {
      throw mutationError
    }
    if (!accepted(observed)) {
      throw mutationError
    }
  }
  // State reads may reflect unflushed mutations; an idempotent acknowledgment proves durability.
  return mutate()
}
