/** Shift traditionally forces system browser; the inversion setting instead chooses the other destination when system is already default. */
export function resolveModifierRouting(
  modifierHeld: boolean,
  openLinksInApp: boolean,
  modifierInverts: boolean
): { wantsNephdev: boolean; wantsSystemBrowser: boolean } {
  if (!modifierHeld) {
    return { wantsNephdev: false, wantsSystemBrowser: false }
  }
  if (!modifierInverts) {
    return { wantsNephdev: false, wantsSystemBrowser: true }
  }
  return { wantsNephdev: !openLinksInApp, wantsSystemBrowser: openLinksInApp }
}
