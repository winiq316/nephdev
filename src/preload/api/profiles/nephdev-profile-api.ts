import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartArgs,
  AccountDeletionStartResult
} from '../../../shared/nephdev-profiles/account-deletion'
import type {
  NephdevCloudSignInProgress,
  ConnectCurrentNephdevProfileResult,
  CreateCloudLinkedNephdevProfileArgs,
  CreateCloudLinkedNephdevProfileResult,
  CreateLocalNephdevProfileArgs,
  CreateLocalNephdevProfileResult,
  FindNephdevProfileProjectsByPathArgs,
  FindNephdevProfileProjectsByPathResult,
  NephdevProfileAuthStatus,
  NephdevProfileListResult,
  RefreshCurrentNephdevProfileAuthResult,
  SelectNephdevProfileOrgArgs,
  SelectNephdevProfileOrgResult,
  SignOutCurrentNephdevProfileResult,
  SwitchNephdevProfileArgs,
  SwitchNephdevProfileResult,
  TransferNephdevProfileProjectArgs,
  TransferNephdevProfileProjectResult
} from '../../../shared/nephdev-profiles/nephdev-profiles'
import type {
  NephdevCloudConsoleOpenArgs,
  NephdevCloudConsoleOpenResult
} from '../../../shared/nephdev-cloud-console'

export type NephdevProfileApi = {
  /** True when main detected an OS managed policy at birth, before async authStatus resolves. */
  initialManagedDevice?: boolean
  list: () => Promise<NephdevProfileListResult>
  authStatus: () => Promise<NephdevProfileAuthStatus>
  /** Fires when main changed the stored auth status on its own (e.g. a revoked session). */
  onAuthStatusChanged: (callback: () => void) => () => void
  createLocal: (args?: CreateLocalNephdevProfileArgs) => Promise<CreateLocalNephdevProfileResult>
  createCloudLinked: (
    args?: CreateCloudLinkedNephdevProfileArgs
  ) => Promise<CreateCloudLinkedNephdevProfileResult>
  switchProfile: (args: SwitchNephdevProfileArgs) => Promise<SwitchNephdevProfileResult>
  transferProject: (
    args: TransferNephdevProfileProjectArgs
  ) => Promise<TransferNephdevProfileProjectResult>
  findProjectProfiles: (
    args: FindNephdevProfileProjectsByPathArgs
  ) => Promise<FindNephdevProfileProjectsByPathResult>
  connectCurrent: () => Promise<ConnectCurrentNephdevProfileResult>
  signInProgress: () => Promise<NephdevCloudSignInProgress | null>
  onSignInProgressChanged: (
    callback: (progress: NephdevCloudSignInProgress | null) => void
  ) => () => void
  cancelSignIn: () => Promise<void>
  refreshAuth: () => Promise<RefreshCurrentNephdevProfileAuthResult>
  signOutCurrent: () => Promise<SignOutCurrentNephdevProfileResult>
  selectOrg: (args: SelectNephdevProfileOrgArgs) => Promise<SelectNephdevProfileOrgResult>
  /** Opens a web console page in the system browser, signed in when auth issues a ticket. */
  openCloudConsole: (args: NephdevCloudConsoleOpenArgs) => Promise<NephdevCloudConsoleOpenResult>
  accountDeletionPreview: () => Promise<AccountDeletionPreviewResult>
  accountDeletionStart: (args: AccountDeletionStartArgs) => Promise<AccountDeletionStartResult>
}
