import type { NephdevdProfileStateAuthoritySelection } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-health-types'

/** Exclude paths, profile IDs and serialized state from fleet telemetry. */
export type { NephdevdProfileStateAuthoritySelection }

type NephdevdProfileStateTelemetrySink = (line: string) => void

export function formatNephdevdProfileStateAuthoritySelected(
  selection: NephdevdProfileStateAuthoritySelection
): string {
  // Select fields explicitly so structural typing cannot leak extra runtime data.
  return `[nephdevd-telemetry] ${JSON.stringify({
    event: 'profile_state_authority_selected',
    backend: selection.backend,
    classification: selection.classification,
    authority_mode: selection.authority_mode,
    runtime: selection.runtime,
    migrated: selection.migrated
  })}`
}

/** Use stderr without desktop dependencies; telemetry failures must not block serving. */
export function emitNephdevdProfileStateAuthoritySelected(
  selection: NephdevdProfileStateAuthoritySelection,
  sink: NephdevdProfileStateTelemetrySink = (line) => console.error(line)
): void {
  try {
    sink(formatNephdevdProfileStateAuthoritySelected(selection))
  } catch {}
}
