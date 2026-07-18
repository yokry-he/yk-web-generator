import { describe, expect, it, vi } from 'vitest'

import {
  LEGACY_AUTH_STORAGE_KEY,
  exchangeLegacySession,
  fetchPublicSession,
  logoutSession,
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
})
