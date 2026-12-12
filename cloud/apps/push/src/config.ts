import { PUSH_DEFAULTS } from '@nephdev-cloud/push-contract/push-limits'
import { z } from 'zod'

export const PUSH_DATABASE_POOL_MAX = 10

const OptionalTextSchema = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional()
)

const EnvSchema = z.object({
  NEPHDEV_PUSH_MODE: z.enum(['active', 'validation']).default('active'),
  PORT: z.coerce.number().int().positive().default(8080),
  NEPHDEV_PUSH_PUBLIC_URL: z.string().url(),
  NEPHDEV_PUSH_DATABASE_URL: OptionalTextSchema,
  NEPHDEV_PUSH_DATA_DIR: z.string().min(1).default('./data/push'),
  NEPHDEV_PUSH_DATABASE_POOL_MAX: z.coerce.number().int().positive().max(100).optional(),
  NEPHDEV_PUSH_APNS_KEY: OptionalTextSchema,
  NEPHDEV_PUSH_APNS_KEY_ID: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .regex(/^[A-Z0-9]{10}$/)
      .optional()
  ),
  NEPHDEV_PUSH_APPLE_TEAM_ID: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .regex(/^[A-Z0-9]{10}$/)
      .optional()
  ),
  NEPHDEV_PUSH_APNS_TOPIC: z.string().min(1).max(255).default(PUSH_DEFAULTS.apnsTopic),
  NEPHDEV_PUSH_FCM_PROJECT_ID: z.string().regex(/^[a-z0-9-]{4,64}$/),
  // How many proxies append to x-forwarded-for after the client. 0 is Cloud Run
  // alone; raise it to 1 when a load balancer fronts the service.
  NEPHDEV_PUSH_TRUSTED_PROXY_HOPS: z.coerce.number().int().nonnegative().max(8).default(0)
})

export type ApnsCredentials = { keyPem: string; keyId: string; teamId: string }

export type PushConfig = {
  mode: 'active' | 'validation'
  port: number
  publicUrl: string
  databaseUrl?: string
  dataDir: string
  databasePoolMax: number
  apns?: ApnsCredentials
  apnsTopic: string
  fcmProjectId: string
  trustedProxyHops: number
}

function canonicalOrigin(value: string, name: string): string {
  const url = new URL(value)
  if (url.origin !== value || url.pathname !== '/') throw new Error(`${name} must be an origin`)
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) {
    throw new Error(`${name} must use HTTPS outside loopback development`)
  }
  return value
}

// The APNs key, key id, and team id are one credential; a partial set would
// pass startup and then fail every iOS send at runtime.
function readApnsCredentials(parsed: z.infer<typeof EnvSchema>): ApnsCredentials | undefined {
  const parts = [
    parsed.NEPHDEV_PUSH_APNS_KEY,
    parsed.NEPHDEV_PUSH_APNS_KEY_ID,
    parsed.NEPHDEV_PUSH_APPLE_TEAM_ID
  ]
  const present = parts.filter((value) => value !== undefined).length
  if (present === 0) return undefined
  if (present !== parts.length) {
    throw new Error('APNs key, key id, and team id must be configured together')
  }
  const keyPem = parsed.NEPHDEV_PUSH_APNS_KEY!
  if (!keyPem.includes('-----BEGIN')) throw new Error('NEPHDEV_PUSH_APNS_KEY must be PEM text')
  return {
    keyPem,
    keyId: parsed.NEPHDEV_PUSH_APNS_KEY_ID!,
    teamId: parsed.NEPHDEV_PUSH_APPLE_TEAM_ID!
  }
}

export function loadPushConfig(env: NodeJS.ProcessEnv = process.env): PushConfig {
  const parsed = EnvSchema.parse(
    Object.fromEntries(
      Object.entries(env).map(([key, value]) => [
        key,
        key !== 'NEPHDEV_PUSH_MODE' && value?.trim() === '' ? undefined : value
      ])
    )
  )
  return {
    mode: parsed.NEPHDEV_PUSH_MODE,
    port: parsed.PORT,
    publicUrl: canonicalOrigin(parsed.NEPHDEV_PUSH_PUBLIC_URL, 'NEPHDEV_PUSH_PUBLIC_URL'),
    databaseUrl: parsed.NEPHDEV_PUSH_DATABASE_URL,
    dataDir: parsed.NEPHDEV_PUSH_DATA_DIR,
    databasePoolMax: parsed.NEPHDEV_PUSH_DATABASE_POOL_MAX ?? PUSH_DATABASE_POOL_MAX,
    apns: readApnsCredentials(parsed),
    apnsTopic: parsed.NEPHDEV_PUSH_APNS_TOPIC,
    fcmProjectId: parsed.NEPHDEV_PUSH_FCM_PROJECT_ID,
    trustedProxyHops: parsed.NEPHDEV_PUSH_TRUSTED_PROXY_HOPS
  }
}
