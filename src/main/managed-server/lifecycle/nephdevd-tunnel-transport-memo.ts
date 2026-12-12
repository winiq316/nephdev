export type NephdevdTunnelTransport = 'tcp_forward' | 'stdio_bridge'

const transports = new Map<string, NephdevdTunnelTransport>()

export function rememberNephdevdTunnelTransport(
  targetId: string,
  transport: NephdevdTunnelTransport
): void {
  transports.set(targetId, transport)
}

export function knownNephdevdTunnelTransport(targetId: string): NephdevdTunnelTransport | null {
  return transports.get(targetId) ?? null
}
