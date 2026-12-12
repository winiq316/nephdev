import type * as core from './runtime-environment-managed-nephdevd-operations'
import { submitEnvironmentStoreCommand } from './runtime-environment-store-worker-client'

export async function addManagedNephdevdEnvironment(
  ...args: Parameters<typeof core.addManagedNephdevdEnvironment>
): Promise<ReturnType<typeof core.addManagedNephdevdEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'addManagedNephdevdEnvironment',
    args
  })
  if (reply.operation !== 'addManagedNephdevdEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function removeManagedNephdevdEnvironment(
  ...args: Parameters<typeof core.removeManagedNephdevdEnvironment>
): Promise<ReturnType<typeof core.removeManagedNephdevdEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'removeManagedNephdevdEnvironment',
    args
  })
  if (reply.operation !== 'removeManagedNephdevdEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function refreshManagedNephdevdPairing(
  ...args: Parameters<typeof core.refreshManagedNephdevdPairing>
): Promise<ReturnType<typeof core.refreshManagedNephdevdPairing>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'refreshManagedNephdevdPairing',
    args
  })
  if (reply.operation !== 'refreshManagedNephdevdPairing') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function moveManagedNephdevdLocalPort(
  ...args: Parameters<typeof core.moveManagedNephdevdLocalPort>
): Promise<ReturnType<typeof core.moveManagedNephdevdLocalPort>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'moveManagedNephdevdLocalPort',
    args
  })
  if (reply.operation !== 'moveManagedNephdevdLocalPort') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function recordManagedNephdevdMigration(
  ...args: Parameters<typeof core.recordManagedNephdevdMigration>
): Promise<ReturnType<typeof core.recordManagedNephdevdMigration>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'recordManagedNephdevdMigration',
    args
  })
  if (reply.operation !== 'recordManagedNephdevdMigration') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}
