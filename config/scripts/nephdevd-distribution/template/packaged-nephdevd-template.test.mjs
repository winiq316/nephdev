import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { nephdevdTemplateMacEntitlements } = require('./packaged-nephdevd-template.cjs')

const ENTITLEMENTS = '/repo/resources/build/entitlements.mac.plist'
const TEMPLATE_DIR = join('/app/Contents/Resources', 'nephdevd-template')

describe('nephdevdTemplateMacEntitlements', () => {
  it('gives the nephdevd server binary the app entitlements', () => {
    const nephdevd = join(TEMPLATE_DIR, 'targets', 'darwin-arm64', 'nephdevd')
    expect(nephdevdTemplateMacEntitlements(nephdevd, ENTITLEMENTS)).toBe(ENTITLEMENTS)
  })

  it('signs other template binaries with default entitlements', () => {
    for (const path of [
      join('/app/Contents/Resources', 'ripgrep', 'darwin-arm64', 'rg'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'nephdevd-browser'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'nephdevd.node'),
      join(TEMPLATE_DIR, 'nephdevd', 'addon.node')
    ]) {
      expect(nephdevdTemplateMacEntitlements(path, ENTITLEMENTS)).toBeUndefined()
    }
  })
})
