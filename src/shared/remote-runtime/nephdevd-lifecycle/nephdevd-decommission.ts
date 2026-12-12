import type { NephdevdManagedRefusal } from './nephdevd-managed-runtime'
import type { NephdevdDaemonRetirementVerdict } from './nephdevd-stop-request'

export type NephdevdDecommissionResult =
  | {
      outcome: 'decommissioned'
      version: string
      /** The daemon's fate: `retired`, or kept with its terminals (`live`/`unverifiable`). */
      retirement: NephdevdDaemonRetirementVerdict
    }
  | NephdevdManagedRefusal
