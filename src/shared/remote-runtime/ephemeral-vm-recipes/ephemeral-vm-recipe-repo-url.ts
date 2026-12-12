import { stripCredentialsFromMessage } from '../../git/remotes/git-remote-error'
import type { NephdevVmRecipe } from '../../workspace-setup/nephdev-yaml-hook-types'

export function getProvisionedRootRecipeRepoUrl(
  checkoutMode: NephdevVmRecipe['checkoutMode'],
  remoteUrl: string | undefined
): string | undefined {
  if (checkoutMode !== 'provisioned-root' || !remoteUrl) {
    return undefined
  }
  return stripCredentialsFromMessage(remoteUrl)
}
