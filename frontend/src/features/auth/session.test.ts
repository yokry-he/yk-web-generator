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
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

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
      reason: null,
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
    expect(source.state.value).toEqual({ status: 'anonymous', session: null, csrfToken: '', reason: null })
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

  it('does not let a late 401 from session A clear an accepted session B', async () => {
    let resolveRequest!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => { resolveRequest = resolve }))
    const source = createAuthSessionSource({ fetcher })
    source.accept(session)
    const request = source.request('/api/projects')
    source.accept({
      ...session,
      user: { ...session.user, id: 'user-2', displayName: 'B' },
      csrfToken: 'csrf-b',
    })

    resolveRequest(jsonResponse({ code: 'unauthorized', message: 'Authentication is required.' }, { status: 401 }))
    await request

    expect(source.state.value.status).toBe('authenticated')
    expect(source.state.value.session?.user.id).toBe('user-2')
    expect(source.state.value.csrfToken).toBe('csrf-b')
  })

  it('does not let a late restore overwrite an accepted session B', async () => {
    let resolveRestore!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => { resolveRestore = resolve }))
    const source = createAuthSessionSource({ fetcher })
    const restore = source.restore()
    source.accept({
      ...session,
      user: { ...session.user, id: 'user-2', displayName: 'B' },
      csrfToken: 'csrf-b',
    })
    resolveRestore(jsonResponse(session))

    await restore
    expect(source.state.value.session?.user.id).toBe('user-2')
    expect(source.state.value.csrfToken).toBe('csrf-b')
  })

  it('transitions only once when concurrent requests return 401', async () => {
    let resolveFirst!: (response: Response) => void
    let resolveSecond!: (response: Response) => void
    const fetcher = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveSecond = resolve }))
    const source = createAuthSessionSource({ fetcher })
    source.accept(session)
    const first = source.request('/api/projects/one')
    const second = source.request('/api/projects/two')

    resolveFirst(jsonResponse({}, { status: 401 }))
    await first
    const anonymousState = source.state.value
    resolveSecond(jsonResponse({}, { status: 401 }))
    await second

    expect(source.state.value).toBe(anonymousState)
  })

  it.each([401, 500])('fails closed with logout_unconfirmed when logout returns %i', async (status) => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ code: 'logout_failed', message: 'failed' }, { status }))
    const source = createAuthSessionSource({ fetcher })
    source.accept(session)

    await expect(source.logout()).rejects.toBeDefined()
    expect(source.state.value).toMatchObject({ status: 'anonymous', reason: 'logout_unconfirmed' })
  })

  it('fails closed with logout_unconfirmed on a logout network failure', async () => {
    const source = createAuthSessionSource({ fetcher: vi.fn().mockRejectedValue(new TypeError('network detail')) })
    source.accept(session)

    await expect(source.logout()).rejects.toMatchObject({ code: 'logout_unconfirmed' })
    expect(source.state.value).toMatchObject({ status: 'anonymous', reason: 'logout_unconfirmed' })
  })

  it('bounds restore and aborts its request when the bootstrap timeout expires', async () => {
    vi.useFakeTimers()
    const captured: { signal?: AbortSignal } = {}
    const source = createAuthSessionSource({
      timeoutMs: 100,
      fetcher: vi.fn((_input, init) => {
        captured.signal = init?.signal ?? undefined
        return new Promise<Response>(() => undefined)
      }),
    })

    const restore = expect(source.restore()).rejects.toMatchObject({ code: 'session_unavailable' })
    await vi.advanceTimersByTimeAsync(100)
    await restore
    expect(captured.signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(source.state.value.status).toBe('unknown')
  })

  it('normalizes a synchronous abort rejection to session_unavailable', async () => {
    vi.useFakeTimers()
    const source = createAuthSessionSource({
      timeoutMs: 100,
      fetcher: vi.fn((_input, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('request aborted', 'AbortError'))
        }, { once: true })
      })),
    })

    const restore = expect(source.restore()).rejects.toMatchObject({ code: 'session_unavailable' })
    await vi.advanceTimersByTimeAsync(100)
    await restore
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not trust a malformed 401 as an anonymous session response', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      code: 'unauthorized',
      message: 'Authentication is required.',
      extra: true,
    }, { status: 401 }))
    const source = createAuthSessionSource({ fetcher })

    await expect(source.restore()).rejects.toMatchObject({ code: 'invalid_error_response' })
    expect(source.state.value.status).toBe('unknown')
  })

  it('checks the cookie session first and exchanges legacy auth only after a 401', async () => {
    const storage = { getItem: vi.fn(() => 'legacy-once'), removeItem: vi.fn() }
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ code: 'unauthorized', message: 'Authentication is required.' }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse(session))
    const source = createAuthSessionSource({ fetcher })

    await expect(source.migrateLegacySession(storage)).resolves.toMatchObject({ user: { id: 'user-1' } })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/auth/session')
    expect(fetcher.mock.calls[1]?.[0]).toBe('/api/auth/exchange')
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).has('Authorization')).toBe(false)
    expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('Authorization')).toBe('Bearer legacy-once')
  })

  it('keeps a valid cookie session and does not exchange the legacy token', async () => {
    const storage = { getItem: vi.fn(() => 'legacy-once'), removeItem: vi.fn() }
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(session))
    const source = createAuthSessionSource({ fetcher })

    await source.migrateLegacySession(storage)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith('/api/auth/session', expect.anything())
  })

  it('does not exchange legacy auth after non-401 session failures', async () => {
    const storage = { getItem: vi.fn(() => 'legacy-once'), removeItem: vi.fn() }
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ code: 'authentication_failed', message: 'failed' }, { status: 500 }))
    const source = createAuthSessionSource({ fetcher })

    await expect(source.migrateLegacySession(storage)).rejects.toBeDefined()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('does not exchange legacy auth after a malformed 401 response', async () => {
    const storage = { getItem: vi.fn(() => 'legacy-once'), removeItem: vi.fn() }
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      code: 'unauthorized',
      message: 'Authentication is required.',
      extra: true,
    }, { status: 401 }))
    const source = createAuthSessionSource({ fetcher })

    await expect(source.migrateLegacySession(storage)).rejects.toMatchObject({ code: 'invalid_error_response' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('does not let a late legacy migration overwrite an accepted session B', async () => {
    let resolvePreflight!: (response: Response) => void
    const storage = { getItem: vi.fn(() => 'legacy-once'), removeItem: vi.fn() }
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => { resolvePreflight = resolve }))
    const source = createAuthSessionSource({ fetcher })
    const migration = source.migrateLegacySession(storage)
    source.accept({
      ...session,
      user: { ...session.user, id: 'user-2', displayName: 'B' },
      csrfToken: 'csrf-b',
    })
    resolvePreflight(jsonResponse(session))

    await migration
    expect(source.state.value.session?.user.id).toBe('user-2')
    expect(source.state.value.csrfToken).toBe('csrf-b')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('bounds a legacy exchange that never settles', async () => {
    vi.useFakeTimers()
    const storage = { getItem: vi.fn(() => 'legacy-once'), removeItem: vi.fn() }
    const captured: { signal?: AbortSignal } = {}
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ code: 'unauthorized', message: 'Authentication is required.' }, { status: 401 }))
      .mockImplementationOnce((_input, init) => {
        captured.signal = init?.signal ?? undefined
        return new Promise<Response>(() => undefined)
      })
    const source = createAuthSessionSource({ fetcher, timeoutMs: 100 })

    const migration = expect(source.migrateLegacySession(storage)).rejects.toMatchObject({ code: 'session_unavailable' })
    await vi.advanceTimersByTimeAsync(100)
    await migration
    expect(captured.signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([99, 30_001, Number.NaN])('rejects an unsafe authentication timeout %s', (timeoutMs) => {
    expect(() => createAuthSessionSource({ timeoutMs })).toThrow(RangeError)
  })

  it.each([
    '//evil.test/api',
    'https://evil.test/api/projects',
    '/projects',
    '/api/../admin',
    '/api/projects/../admin',
    '/api/%2e%2e/admin',
    '/api/projects/%2e%2e/admin',
    '/api/projects/%2E%2e/admin',
    '/api/projects/%252e%252e/admin',
    '/api/projects/%252fadmin',
    '/api/projects/%255cadmin',
    '/api/%2E%2E%2Fadmin',
    '/api/a%2f..%2fadmin',
    '/api/a%5c..%5cadmin',
    '/api/\\../admin',
    '/api/projects#private-fragment',
  ])(
    'rejects non-application request path %s before fetch',
    async (path) => {
      const fetcher = vi.fn()
      const source = createAuthSessionSource({ fetcher })
      await expect(source.request(path)).rejects.toThrow('same-origin /api/ path')
      expect(fetcher).not.toHaveBeenCalled()
    },
  )

  it('preserves caller headers while deriving the method only from init', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok: true }))
    const source = createAuthSessionSource({ fetcher })
    source.accept(session)
    await source.request('/api/projects', { method: 'PATCH', headers: { 'X-Trace-ID': 'trace-1' } })
    const init = fetcher.mock.calls[0]?.[1]
    expect(init?.method).toBe('PATCH')
    expect(new Headers(init?.headers).get('X-Trace-ID')).toBe('trace-1')
    expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('csrf-secret')
  })

  it('allows encoded opaque values only in the query string', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok: true }))
    const source = createAuthSessionSource({ fetcher })
    const path = '/api/builder/templates?cursor=opaque%2Fvalue%252e'

    await source.request(path)
    expect(fetcher).toHaveBeenCalledWith(path, expect.anything())
  })
})
