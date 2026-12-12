// The NephDev profile this nephdevd opened at startup, which it serves for the process's life.

let served: string | null = null

export function recordNephdevdServedProfile(profileId: string): void {
  served = profileId
}

/** Null before a profile opens: nothing is served yet. */
export function nephdevdServedProfileId(): string | null {
  return served
}
