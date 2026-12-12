/** Standalone compiled `nephdevd` executable names used by zero-Node distribution slots. */
export const NEPHDEVD_STANDALONE_POSIX_EXECUTABLE = 'nephdevd'
export const NEPHDEVD_STANDALONE_WINDOWS_EXECUTABLE = 'nephdevd.exe'

export function nephdevdStandaloneExecutable(target: string): string {
  return target === 'win32' || target.startsWith('win32-')
    ? NEPHDEVD_STANDALONE_WINDOWS_EXECUTABLE
    : NEPHDEVD_STANDALONE_POSIX_EXECUTABLE
}
