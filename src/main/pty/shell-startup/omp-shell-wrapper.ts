// Typed OMP needs NephDev's status extension explicitly; preserve PI_CODING_AGENT_DIR as the user's mutable auth/config/session home.

const OMP_SUBCOMMANDS = [
  '__complete',
  'acp',
  'agents',
  'auth-broker',
  'auth-gateway',
  'bench',
  'commit',
  'completions',
  'config',
  'dry-balance',
  'gallery',
  'grep',
  'grievances',
  'install',
  'join',
  'models',
  'plugin',
  'read',
  'say',
  'search',
  'setup',
  'shell',
  'ssh',
  'stats',
  'tiny-models',
  'token',
  'ttsr',
  'update',
  'usage',
  'worktree',
  'q',
  'wt'
] as const

export function getPosixOmpShellWrapper(): string {
  const subcommands = OMP_SUBCOMMANDS.map((value) => `'${value}'`).join('|')
  return `# Why: OMP does not auto-load NephDev's managed status extension; wrap only
# interactive launch invocations so subcommands such as \`omp config\` keep
# their normal argv shape.
__nephdev_omp_should_skip_extension() {
  case "\${1:-}" in
    'help'|'--help'|'-h'|'--version'|'-v') return 0 ;;
    ${subcommands}) return 0 ;;
  esac
  return 1
}
__nephdev_omp_cwd_is_usable() {
  local __nephdev_physical_cwd
  [[ -x . ]] || return 1
  if [[ -n "\${PWD:-}" && -d "\${PWD:-}" ]]; then
    [[ "\${PWD}" -ef . ]]
  else
    # Why compare the path: shell builtins can print a cached path for a deleted cwd.
    __nephdev_physical_cwd="$(builtin pwd -P 2>/dev/null)" || return 1
    [[ -d "$__nephdev_physical_cwd" && "$__nephdev_physical_cwd" -ef . ]]
  fi
}
__nephdev_omp_invoke() {
  local __nephdev_use_extension="$1"
  shift
  if [[ $__nephdev_use_extension -eq 1 && -n "\${NEPHDEV_OMP_STATUS_EXTENSION:-}" && -f "\${NEPHDEV_OMP_STATUS_EXTENSION}" ]]; then
    if [[ "\${1:-}" == "launch" ]]; then
      shift
      command omp launch --extension "\${NEPHDEV_OMP_STATUS_EXTENSION}" "$@"
    else
      command omp --extension "\${NEPHDEV_OMP_STATUS_EXTENSION}" "$@"
    fi
  else
    command omp "$@"
  fi
}
__nephdev_omp() {
  local __nephdev_use_extension=1
  __nephdev_omp_should_skip_extension "\${1:-}" && __nephdev_use_extension=0
  if ! __nephdev_omp_cwd_is_usable; then
    local __nephdev_logical_cwd="\${PWD:-\${NEPHDEV_WORKTREE_PATH:-\${NEPHDEV_ROOT_PATH:-}}}"
    # Why: a restored shell can retain the deleted directory inode after its path is recreated.
    (
      if [[ -z "$__nephdev_logical_cwd" ]]; then
        printf 'NephDev: OMP cannot start because no terminal working directory is available. Open a new terminal in an existing directory.\\n' >&2
        return 1
      fi
      if ! builtin cd -P -- "$__nephdev_logical_cwd" 2>/dev/null; then
        printf 'NephDev: OMP cannot access the terminal working directory "%s". Open a new terminal in an existing directory.\\n' "$__nephdev_logical_cwd" >&2
        return 1
      fi
      __nephdev_omp_invoke "$__nephdev_use_extension" "$@"
    )
  else
    __nephdev_omp_invoke "$__nephdev_use_extension" "$@"
  fi
}
if [[ -n "\${NEPHDEV_OMP_STATUS_EXTENSION:-}" ]]; then
  # Why the function reserved word: it suppresses alias expansion of the name, which
  # an \`alias omp\` otherwise rewrites at parse time, aborting the rest of the file.
  function omp { __nephdev_omp "$@"; }
fi
`
}

export function getPowerShellOmpShellWrapper(): string {
  const subcommands = OMP_SUBCOMMANDS.map((value) => `'${value}'`).join(', ')
  return `# Why: OMP does not auto-load NephDev's managed status extension; wrap only
# interactive launch invocations so subcommands such as \`omp config\` keep
# their normal argv shape.
function Global:__NephdevOmpShouldSkipExtension {
    param([string]$Name)
    $skip = @("help", "--help", "-h", "--version", "-v") + @(${subcommands})
    return $skip -contains $Name
}
if ($env:NEPHDEV_OMP_STATUS_EXTENSION) {
    function Global:omp {
        $nephdevUseExtension = -not (__NephdevOmpShouldSkipExtension -Name ([string]($args[0])))
        $nephdevStatus = 0
        $nephdevCommand = Get-Command omp -CommandType Application,ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $nephdevCommand) {
            Write-Error "omp executable not found"
            $nephdevStatus = 127
        } elseif ($nephdevUseExtension -and $env:NEPHDEV_OMP_STATUS_EXTENSION -and
            (Test-Path -LiteralPath $env:NEPHDEV_OMP_STATUS_EXTENSION)) {
            if ($args.Count -gt 0 -and $args[0] -eq "launch") {
                $nephdevLaunchArgs = @($args | Select-Object -Skip 1)
                & $nephdevCommand.Source launch --extension $env:NEPHDEV_OMP_STATUS_EXTENSION @nephdevLaunchArgs
            } else {
                & $nephdevCommand.Source --extension $env:NEPHDEV_OMP_STATUS_EXTENSION @args
            }
            $nephdevStatus = $LASTEXITCODE
        } else {
            & $nephdevCommand.Source @args
            $nephdevStatus = $LASTEXITCODE
        }

        $global:LASTEXITCODE = $nephdevStatus
    }
}
`
}
