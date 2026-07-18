import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAuthSessionSource } from './session'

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

describe('in-memory authentication session', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('resolves the default fetch implementation at request time', async () => {
    const source = createAuthSessionSource()
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok: true }))
    vi.stubGlobal('fetch', fetcher)
    await source.request('/api/projects')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('deduplicates concurrent restore calls and exposes restoring before completion', async () => {
    let resolve!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>((done) => { resolve = done }))
    const source = createAuthSessionSource({ fetcher })

    const first = source.restore()
    const second = source.restore()
    expect(source.state.value.status).toBe('restoring')
    expect(fetcher).toHaveBeenCalledTimes(1)
    resolve(jsonResponse(session))

    const { csrfToken: _csrfToken, ...publicSession } = session
    await expect(Promise.all([first, second])).resolves.toEqual([publicSession, publicSession])
    expect(source.state.value).toEqual({
      status: 'authenticated',
      session: publicSession,
      csrfToken: 'csrf-secret',
    })
  })

  it('always includes cookies and injects CSRF only for mutations', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok: true }))
    const source = createAuthSessionSource({ fetcher })
    source.accept(session)

    await source.request('/api/projects', {
      headers: { Authorization: 'caller-secret', 'X-CSRF-Token': 'stale-csrf' },
    })
    await source.request('/api/projects/generate', {
      method: 'POST',
      body: '{}',
      headers: { Authorization: 'caller-secret', 'X-CSRF-Token': 'stale-csrf' },
    })

    expect(fetcher.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ credentials: 'include' }))
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).has('X-CSRF-Token')).toBe(false)
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).has('Authorization')).toBe(false)
    expect(fetcher.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ credentials: 'include' }))
    expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('X-CSRF-Token')).toBe('csrf-secret')
    expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).has('Authorization')).toBe(false)
  })

  it('clears authentication on 401 but preserves it on 403', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: {} }, { status: 403 }))
      .mockResolvedValueOnce(jsonResponse({ error: {} }, { status: 401 }))
    const source = createAuthSessionSource({ fetcher })
    source.accept(session)

    expect((await source.request('/api/admin')).status).toBe(403)
    expect(source.state.value.status).toBe('authenticated')
    expect((await source.request('/api/admin')).status).toBe(401)
    expect(source.state.value).toEqual({ status: 'anonymous', session: null, csrfToken: '' })
  })

  it('removes a legacy token before attempting a one-time exchange and never restores it', async () => {
    const order: string[] = []
    const storage = {
      getItem: vi.fn(() => 'legacy-once'),
      removeItem: vi.fn(() => { order.push('remove') }),
    }
    const fetcher = vi.fn(() => {
      order.push('fetch')
      return Promise.resolve(jsonResponse({ error: {} }, { status: 500 }))
    })
    const source = createAuthSessionSource({ fetcher })

    await expect(source.migrateLegacySession(storage)).rejects.toBeDefined()
    expect(order).toEqual(['remove', 'fetch'])
    expect(storage.getItem).toHaveBeenCalledTimes(1)
    expect(storage.removeItem).toHaveBeenCalledTimes(1)
    expect(source.state.value.status).not.toBe('authenticated')
  })

  it.each(['read', 'remove'] as const)('skips exchange when legacy storage %s access is blocked', async (failure) => {
    const fetcher = vi.fn()
    const storage = {
      getItem: vi.fn(() => {
        if (failure === 'read') throw new DOMException('blocked', 'SecurityError')
        return 'legacy-once'
      }),
      removeItem: vi.fn(() => {
        if (failure === 'remove') throw new DOMException('blocked', 'SecurityError')
      }),
    }
    const source = createAuthSessionSource({ fetcher })

    await expect(source.migrateLegacySession(storage)).resolves.toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
    expect(source.state.value.status).toBe('unknown')
  })
})
