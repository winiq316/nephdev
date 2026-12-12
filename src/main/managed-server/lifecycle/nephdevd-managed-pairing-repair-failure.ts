export const NEPHDEVD_PAIRING_REPAIR_FAILED_CODE = 'nephdevd_pairing_repair_failed'

export class NephdevdManagedPairingRepairFailedError extends Error {
  readonly code = NEPHDEVD_PAIRING_REPAIR_FAILED_CODE
  constructor(reason: string) {
    super(
      `${NEPHDEVD_PAIRING_REPAIR_FAILED_CODE}: the NephDev server on this host no longer accepts this ` +
        `computer, and NephDev couldn't pair with it again over SSH: ${reason}. Nothing on the host ` +
        `was stopped; its terminals can't be verified until NephDev pairs again. Connect again to retry.`
    )
    this.name = 'NephdevdManagedPairingRepairFailedError'
  }
}
