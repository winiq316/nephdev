import { describe, expect, it } from 'vitest'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import {
  isTerminalSignInWaitError,
  signInWaitRetryDelayMs,
  validateManagedWslApprovalUrl
} from './bot-host-nephdev-account-browser'

describe('validateManagedWslApprovalUrl', () => {
  it('accepts NephDev Cloud approval pages and rejects non-NephDev or spoofed URLs', () => {
    expect(validateManagedWslApprovalUrl('https://login.onnephdev.dev/device?code=ABCD-1234')).toEqual(
      { ok: true }
    )
    expect(validateManagedWslApprovalUrl('https://login.onnephdev.dev/approve')).toEqual({ ok: true })

    for (const hostileUrl of [
      'http://login.onnephdev.dev/device?code=ABCD-1234',
      'https://login.onnephdev.dev@evil.example/device',
      'https://login.onnephdev.dev.evil.example/device',
      'https://evil.example/https://login.onnephdev.dev/device',
      'javascript:alert(1)',
      'file:///C:/Windows/System32/calc.exe',
      ''
    ]) {
      const result = validateManagedWslApprovalUrl(hostileUrl)
      expect(result.ok, `expected ${hostileUrl} to be rejected`).toBe(false)
      if (!result.ok) {
        expect(result.error).toBeTruthy()
      }
    }
  })
})

describe('sign-in wait retry bounds', () => {
  it('treats stopped, unavailable, and inactive-flow errors as terminal and caps transient backoff', () => {
    const idleStopped = new RuntimeRpcCallError({
      id: '1',
      ok: false,
      error: { code: 'runtime_idle_stopped', message: 'Host idle stopped' }
    })
    const unavailable = new RuntimeRpcCallError({
      id: '2',
      ok: false,
      error: { code: 'remote_runtime_unavailable', message: 'Host disconnected' }
    })
    const transient = new RuntimeRpcCallError({
      id: '3',
      ok: false,
      error: { code: 'timeout', message: 'Timed out' }
    })

    expect(isTerminalSignInWaitError(idleStopped)).toBe(true)
    expect(isTerminalSignInWaitError(unavailable)).toBe(true)
    expect(
      isTerminalSignInWaitError(new Error('This sign-in is no longer active in this client.'))
    ).toBe(true)
    expect(isTerminalSignInWaitError(transient)).toBe(false)

    expect(signInWaitRetryDelayMs(1)).toBe(2_000)
    expect(signInWaitRetryDelayMs(2)).toBe(4_000)
    expect(signInWaitRetryDelayMs(3)).toBe(8_000)
    expect(signInWaitRetryDelayMs(4)).toBeNull()
  })
})
