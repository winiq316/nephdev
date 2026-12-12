/** How this copy of NephDev was installed; decides the last step the user takes to delete the app. */
export type NephdevUninstallInstallKind =
  | 'mac-app'
  | 'mac-homebrew'
  | 'windows-installer'
  | 'linux-appimage'
  | 'linux-package'
  | 'unknown'

/** One part of the cleanup, run in this order. */
export type NephdevUninstallStep =
  | 'agent-hooks'
  | 'cli-command'
  | 'background-service'
  | 'hook-scripts'
  | 'ssh-hosts'
  | 'terminal-daemon'

export const NEPHDEV_UNINSTALL_STEPS: readonly NephdevUninstallStep[] = [
  'agent-hooks',
  'cli-command',
  'background-service',
  'hook-scripts',
  'ssh-hosts',
  // Last, so no other step depends on it; it ends the user's open terminals.
  'terminal-daemon'
]

/**
 * `kept-shared`: another NephDev build still uses it, so it stays.
 * `needs-user`: NephDev can't do it from here (an offline SSH host); the entry names what to run.
 */
export type NephdevUninstallEntryState = 'present' | 'removed' | 'kept-shared' | 'needs-user' | 'error'

/** A file NephDev changes; `nephdevData` is set when it sits in NephDev's own data folder. */
export type NephdevUninstallPath = {
  /** The full path, with the home folder shown as `~`. */
  path: string
  /** `relative` is the part after the account home or the data folder. */
  nephdevData: { kind: 'codex-account' | 'app-data'; relative: string } | null
}

export type NephdevUninstallAgentEntry = {
  agent: string
  /** Every file NephDev changes or deletes for this agent. */
  paths: NephdevUninstallPath[]
  state: NephdevUninstallEntryState
  /** One short line, e.g. "Permission denied". */
  detail: string | null
}

export type NephdevUninstallHostEntry = {
  hostId: string
  label: string
  connected: boolean
  state: NephdevUninstallEntryState
  detail: string | null
}

export type NephdevUninstallSimpleEntry = {
  /** What the row shows on the right: a path, a command name, or a service label. */
  location: string
  state: NephdevUninstallEntryState
  detail: string | null
  /** Internal, not rendered: the directory the background service units were found in when planned. */
  unitDirectory?: string
}

/** What would change, and after a step runs, what did. Steps with nothing to do are null or empty. */
export type NephdevUninstallPlan = {
  installKind: NephdevUninstallInstallKind
  agents: NephdevUninstallAgentEntry[]
  cliCommand: (NephdevUninstallSimpleEntry & { commandName: string }) | null
  backgroundService: NephdevUninstallSimpleEntry | null
  hookScripts: NephdevUninstallSimpleEntry | null
  hosts: NephdevUninstallHostEntry[]
  /** This machine's terminal daemon, present only while one is running; stopping it ends open terminals. */
  terminalDaemon: NephdevUninstallSimpleEntry | null
  /** Set when another NephDev build (stable, RC or dev) still uses the shared hooks. */
  otherNephdevBuildName: string | null
  /** The app bundle, AppImage or install folder to reveal, when there is one. */
  appPath: string | null
  /** The command that deletes the app when the OS needs one (Homebrew, apt, dnf). */
  removeAppCommand: string | null
}

export type NephdevUninstallRunStepArgs = {
  step: NephdevUninstallStep
  /** Retry only these agents or hosts. */
  only?: string[]
}

export type NephdevUninstallFinishAction = 'quit' | 'reveal-app' | 'open-windows-uninstaller'
