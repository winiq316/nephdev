/** Set by `nephdev serve` on its nephdevd child: '1' when a service manager supervises it, '' otherwise. */
export const NEPHDEV_SERVE_SUPERVISED_ENV = 'NEPHDEV_SERVE_SUPERVISED'

/** EX_TEMPFAIL: a supervised nephdevd had no terminal daemon, so its terminals would die on restart. */
export const NEPHDEVD_EXIT_TERMINALS_NOT_DURABLE = 75
