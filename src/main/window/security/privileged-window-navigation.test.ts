import { describe, expect, it } from 'vitest'
import { normalizePrivilegedExternalUrl } from './privileged-window-navigation'

describe('normalizePrivilegedExternalUrl', () => {
  it('allows exact NephDev support mailto and safe http(s) URLs', () => {
    expect(normalizePrivilegedExternalUrl('mailto:help@nephdev.dev')).toBe('mailto:help@nephdev.dev')
    expect(normalizePrivilegedExternalUrl('  MAILTO:Help@Stably.ai  ')).toBe(
      'MAILTO:Help@Stably.ai'
    )
    expect(normalizePrivilegedExternalUrl('https://console.onnephdev.dev')).toBe(
      'https://console.onnephdev.dev/'
    )
  })

  it('rejects arbitrary mailto recipients, query headers, and non-http schemes', () => {
    expect(
      normalizePrivilegedExternalUrl('mailto:help@nephdev.dev?body=hello&attach=/etc/passwd')
    ).toBeNull()
    expect(
      normalizePrivilegedExternalUrl('mailto:help@nephdev.dev?bcc=attacker@example.com')
    ).toBeNull()
    expect(normalizePrivilegedExternalUrl('mailto:someone-else@example.com')).toBeNull()
    expect(
      normalizePrivilegedExternalUrl('mailto:help@nephdev.dev%0Abcc:attacker@example.com')
    ).toBeNull()
    expect(normalizePrivilegedExternalUrl('javascript:alert(1)')).toBeNull()
    expect(normalizePrivilegedExternalUrl('file:///etc/passwd')).toBeNull()
  })
})
