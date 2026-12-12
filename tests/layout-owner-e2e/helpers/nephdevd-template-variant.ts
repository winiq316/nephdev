// Change only template build identity to model an app update bundling a newer nephdevd.
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  NEPHDEVD_TEMPLATE_MANIFEST_FILENAME,
  NEPHDEVD_VERSION
} from '../../../src/shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'

const ENTRY = 'nephdevd.js'

/** Rewrites `templateDir` in place; its manifest keeps verifying. */
export function makeNephdevdTemplateVariant(templateDir: string, tag: string): void {
  const entry = path.join(templateDir, ENTRY)
  appendFileSync(entry, `\n// nephdevd e2e template variant ${tag}\n`)
  const manifestPath = path.join(templateDir, NEPHDEVD_TEMPLATE_MANIFEST_FILENAME)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.commonSha256[ENTRY] = createHash('sha256').update(readFileSync(entry)).digest('hex')
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
}

/** The host's activation record, read the way a client reads it. */
export function readHostNephdevdActivation(exec: (command: string) => string): {
  active?: string
  previous?: string
  activeAppVersion?: string
} {
  return JSON.parse(exec('cat "$HOME/.nephdev-remote/nephdevd-active.json"'))
}

export function isNephdevdFullVersion(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(`${NEPHDEVD_VERSION}+`)
}
