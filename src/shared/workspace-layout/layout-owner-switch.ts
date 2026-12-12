// COMPAT(layout-owner): the startup switch; remove after the window-owned path is deleted, with every NEPHDEV_LAYOUT_OWNER_IS_MAIN read.
// Centralize the layout owner so all branch points are searchable; main enables the new path.
// Read once per process from the internal startup setting (layout-owner-startup.ts); off by default.
import { readStartupLayoutOwner } from './layout-owner-startup'

/** Substituted by the dark builds (config/dark-build-switches.cjs); undeclared elsewhere. */
declare const NEPHDEV_LAYOUT_OWNER: 'window' | 'main' | undefined

export const NEPHDEV_LAYOUT_OWNER_IS_MAIN =
  // Read the define here, not through LAYOUT_OWNER_BUILD_ENABLED: the bundler folds only a local constant,
  // so shipped builds drop every branch on this switch.
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside dark builds; a bare read throws.
  typeof NEPHDEV_LAYOUT_OWNER !== 'undefined' &&
  NEPHDEV_LAYOUT_OWNER === 'main' &&
  readStartupLayoutOwner(globalThis, (message) => console.warn(message)) === 'main'
