let listener: (environmentId: string) => void | Promise<void> = () => {}

export function setManagedNephdevdPairingRepairedListener(
  next: (environmentId: string) => void | Promise<void>
): void {
  listener = next
}

export function notifyManagedNephdevdPairingRepaired(environmentId: string): void | Promise<void> {
  return listener(environmentId)
}
