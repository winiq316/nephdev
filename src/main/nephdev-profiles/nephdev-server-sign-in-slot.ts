import {
  NEPHDEV_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY,
  NEPHDEV_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY
} from '../../shared/nephdev-account-runtime-capabilities'
import type { NephdevServerSignIn } from './nephdev-server-sign-in'

export type NephdevServerSignInSource = NephdevServerSignIn | (() => Promise<NephdevServerSignIn>)

let installedSource: NephdevServerSignInSource | null = null
let resolvedInstance: NephdevServerSignIn | null = null
let loadingPromise: Promise<NephdevServerSignIn | null> | null = null
let generation = 0

/** One account per host process; the runtime advertises the capability only once installed. */
export function installNephdevServerSignIn(server: NephdevServerSignInSource | null): void {
  generation += 1
  resolvedInstance?.dispose()
  resolvedInstance = typeof server === 'function' ? null : server
  installedSource = server
  loadingPromise = null
}

export function getNephdevServerSignIn(): NephdevServerSignIn | null {
  return resolvedInstance
}

export function resolveNephdevServerSignIn(): Promise<NephdevServerSignIn | null> {
  if (resolvedInstance) {
    return Promise.resolve(resolvedInstance)
  }
  const source = installedSource
  if (!source) {
    return Promise.resolve(null)
  }
  if (typeof source !== 'function') {
    resolvedInstance = source
    return Promise.resolve(source)
  }
  if (!loadingPromise) {
    const loadGeneration = generation
    const loading = source()
      .then((instance) => {
        if (generation !== loadGeneration) {
          instance.dispose()
          return resolvedInstance
        }
        resolvedInstance = instance
        return instance
      })
      .catch((error) => {
        if (loadingPromise === loading) {
          loadingPromise = null
        }
        throw error
      })
    loadingPromise = loading
  }
  return loadingPromise
}

export function hasNephdevServerSignInInstalled(): boolean {
  return installedSource !== null
}

/** Only a host that installed its account sign-in can be signed in by a client. */
export function nephdevAccountRuntimeCapabilities(): string[] {
  return installedSource
    ? [
        NEPHDEV_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY,
        NEPHDEV_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY
      ]
    : []
}
