import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../../search/settings-search-keywords'

export const getNephdevAccountSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('auto.components.settings.nephdevAccount.account', 'NephDev account'),
    description: translate(
      'auto.components.settings.nephdevAccount.searchDescription',
      'Sign in or out of the account used by Artifacts and NephDev Relay.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.nephdevAccount.keywordAccount', 'account'),
      ...translateSearchKeyword('auto.components.settings.nephdevAccount.keywordLogin', 'login'),
      ...translateSearchKeyword('auto.components.settings.nephdevAccount.keywordLogout', 'logout'),
      ...translateSearchKeyword('auto.components.settings.nephdevAccount.keywordSignIn', 'sign in'),
      ...translateSearchKeyword('auto.components.settings.nephdevAccount.keywordSignOut', 'sign out'),
      ...translateSearchKeyword('auto.components.settings.nephdevAccount.keywordRelay', 'relay'),
      ...translateSearchKeyword('auto.components.settings.nephdevAccount.keywordCloud', 'cloud')
    ]
  }
])
