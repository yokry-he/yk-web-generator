import { describe, expect, it, vi } from 'vitest'

import {
  LEGACY_AUTH_STORAGE_KEY,
  exchangeLegacySession,
  fetchAuthConfig,
  fetchPublicSession,
  logoutSession,
  requestOTP,
  verifyOTP,
  passwordLogin,
} from './api'

const session = {
  user: { id: 'user-1', displayName: 'YK', status: 'active' as const },
  role: { id: 'role-1', name: 'basic-creator' },
  permissions: [{ code: 'builder.read' }],
  expiresAt: '2026-07-18T12:00:00Z',
  csrfToken: 'csrf-secret',
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
}

describe('authentication API', () => {
  it('submits a password only to the public cookie-session login endpoint', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(session))

    await expect(passwordLogin({ contact: 'creator@example.com', password: 'secret-value' }, fetcher))
      .resolves.toEqual(session)

    expect(fetcher).toHaveBeenCalledWith('/api/login', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contact: 'creator@example.com', password: 'secret-value' }),
    }))
  })

  it('serializes the password into the request body before returning its promise', async () => {
    let wireBody = ''
    let resolveFetch!: (response: Response) => void
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      wireBody = String(init?.body ?? '')
      return new Promise<Response>((resolve) => { resolveFetch = resolve })
    })
    const input = { contact: 'creator@example.com', password: 'secret-value' }
    const request = passwordLogin(input, fetcher)
    input.password = ''

    expect(wireBody).toBe(JSON.stringify({ contact: 'creator@example.com', password: 'secret-value' }))
    expect(input.password).toBe('')
    resolveFetch(jsonResponse(session))
    await expect(request).resolves.toEqual(session)
  })

  it('requests an OTP with a generic challenge response and cookie credentials', async () => {
	const accepted = { status: 'accepted', challengeId: 'challenge-1', retryAfterSeconds: 60, message: 'If the target can receive verification messages, a code has been sent.' }
	const fetcher = vi.fn().mockResolvedValue(jsonResponse(accepted, { status: 202 }))
	await expect(requestOTP({ provider: 'email', target: 'creator@example.com' }, fetcher)).resolves.toEqual(accepted)
	expect(fetcher).toHaveBeenCalledWith('/api/auth/otp/request', expect.objectContaining({
		method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ provider: 'email', target: 'creator@example.com' }),
	}))
  })

  it('verifies an OTP into the same strict cookie session shape', async () => {
	const fetcher = vi.fn().mockResolvedValue(jsonResponse(session))
	await expect(verifyOTP({ provider: 'sms', target: '+8613800138000', challengeId: 'challenge-1', code: '123456' }, fetcher)).resolves.toEqual(session)
	expect(fetcher).toHaveBeenCalledWith('/api/auth/otp/verify', expect.objectContaining({
		method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ provider: 'sms', target: '+8613800138000', challengeId: 'challenge-1', code: '123456' }),
	}))
  })

  it('rejects malformed OTP challenge responses and never accepts a disclosed code', async () => {
	for (const body of [
		{ status: 'accepted', challengeId: '', retryAfterSeconds: 60, message: 'sent' },
		{ status: 'accepted', challengeId: 'challenge', retryAfterSeconds: 0, message: 'sent' },
		{ status: 'accepted', challengeId: 'challenge', retryAfterSeconds: 60, message: 'sent', code: '123456' },
	]) {
		const fetcher = vi.fn().mockResolvedValue(jsonResponse(body, { status: 202 }))
		await expect(requestOTP({ provider: 'email', target: 'a@example.com' }, fetcher)).rejects.toMatchObject({ code: 'invalid_otp_response' })
	}
  })

  it('strictly decodes the public provider configuration', async () => {
    const config = {
      providers: { password: true, email: false, sms: false, google: false, github: false },
      session: { cookie: true, csrfHeader: 'X-CSRF-Token' },
    }
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(config))

    await expect(fetchAuthConfig(fetcher)).resolves.toEqual(config)
    expect(fetcher).toHaveBeenCalledWith('/api/auth/config', expect.objectContaining({
      method: 'GET',
      credentials: 'include',
    }))
  })

  it('rejects undeclared authentication configuration fields', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      providers: { password: true, email: false, sms: false, google: false, github: false, secret: 'no' },
      session: { cookie: true, csrfHeader: 'X-CSRF-Token' },
    }))

    await expect(fetchAuthConfig(fetcher)).rejects.toMatchObject({ code: 'invalid_auth_config_response' })
  })

  it('restores the public session with cookie credentials', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(session))
    await expect(fetchPublicSession(fetcher)).resolves.toEqual(session)
    expect(fetcher).toHaveBeenCalledWith('/api/auth/session', expect.objectContaining({
      method: 'GET',
      credentials: 'include',
    }))
  })

  it('logs out with the in-memory CSRF credential', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    await logoutSession('csrf-secret', fetcher)
    expect(fetcher).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf-secret' }),
    }))
  })

  it('isolates the legacy key and uses Bearer only for the one-time exchange', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(session))
    expect(LEGACY_AUTH_STORAGE_KEY).toBe('yk-platform-token')
    await exchangeLegacySession('legacy-once', fetcher)
    expect(fetcher).toHaveBeenCalledWith('/api/auth/exchange', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: expect.objectContaining({ Authorization: 'Bearer legacy-once' }),
    }))
  })

  it('rejects a session response containing an undeclared credential field', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ...session, token: 'must-not-enter-state' }))
    await expect(fetchPublicSession(fetcher)).rejects.toMatchObject({
      code: 'invalid_session_response',
    })
  })

  it('preserves the stable code from the Go flat error envelope', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      code: 'unauthorized',
      message: 'Authentication is required.',
    }, { status: 401 }))

    await expect(fetchPublicSession(fetcher)).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
      message: 'Authentication is required.',
    })
  })

  it('accepts the known nested error envelope but rejects mixed or extra fields', async () => {
    const nested = vi.fn().mockResolvedValue(jsonResponse({
      error: { code: 'csrf_rejected', message: 'Request authenticity could not be verified.' },
    }, { status: 403 }))
    await expect(logoutSession('csrf', nested)).rejects.toMatchObject({ code: 'csrf_rejected' })

    for (const body of [
      { code: 'unauthorized', message: 'secret detail', requestId: 'extra' },
      { code: 'unauthorized', message: 'secret detail', error: { code: 'other', message: 'other' } },
      { error: { code: 'unauthorized', message: 'secret detail', stack: 'internal' } },
    ]) {
      const fetcher = vi.fn().mockResolvedValue(jsonResponse(body, { status: 401 }))
      await expect(fetchPublicSession(fetcher)).rejects.toMatchObject({
        code: 'invalid_error_response',
        message: 'Authentication request failed.',
      })
    }
  })
})
