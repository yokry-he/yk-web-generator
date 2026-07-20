// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

import { createThemesApi, ThemeApiError } from './api'
import type { ThemeRecord } from './types'

interface RecordedCall {
  url: string
  init?: RequestInit
}

function themeRecord(overrides: Record<string, unknown> = {}): ThemeRecord {
  return {
    id: 'theme-abc',
    ownerId: 'user-1',
    name: 'Sky',
    description: 'Sky theme',
    mode: 'light',
    visibility: 'public',
    type: 'builtin',
    tags: ['sky'],
    tokens: { schema: 'theme/v2', color: { primary: {}, neutral: {}, semantic: {} }, semantic: { light: {} } },
    componentLibraries: ['element-plus'],
    seedColor: '#2563eb',
    version: 3,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-02T00:00:00Z',
    ...overrides,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function stubSource(handler: (call: RecordedCall) => Response | Promise<Response>) {
  const calls: RecordedCall[] = []
  const source = {
    request: vi.fn(async (input: string, init?: RequestInit) => {
      const call: RecordedCall = { url: input, init }
      calls.push(call)
      return handler(call)
    }),
  }
  return { calls, source }
}

describe('createThemesApi', () => {
  it('lists themes with the requested scope', async () => {
    const { calls, source } = stubSource(() => jsonResponse([themeRecord()]))
    const api = createThemesApi(source)

    const records = await api.listThemes('mine')

    expect(calls[0].url).toBe('/api/themes?scope=mine')
    expect(calls[0].init?.method).toBe('GET')
    expect(records).toHaveLength(1)
    expect(records[0].id).toBe('theme-abc')
  })

  it('gets a single theme by id', async () => {
    const { calls, source } = stubSource(() => jsonResponse(themeRecord()))
    const api = createThemesApi(source)

    await api.getTheme('theme-abc')

    expect(calls[0].url).toBe('/api/themes/theme-abc')
    expect(calls[0].init?.method).toBe('GET')
  })

  it('creates themes via POST with JSON body (clone carries only parentId)', async () => {
    const { calls, source } = stubSource(() => jsonResponse(themeRecord({ id: 'theme-clone' }), 201))
    const api = createThemesApi(source)

    await api.createTheme({ parentId: 'theme-abc' })

    expect(calls[0].url).toBe('/api/themes')
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ parentId: 'theme-abc' })
  })

  it('patches with optimistic-lock version in the body', async () => {
    const { calls, source } = stubSource(() => jsonResponse(themeRecord({ version: 4 })))
    const api = createThemesApi(source)

    await api.patchTheme('theme-abc', { name: 'Sky 2', version: 3 })

    expect(calls[0].url).toBe('/api/themes/theme-abc')
    expect(calls[0].init?.method).toBe('PATCH')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ name: 'Sky 2', version: 3 })
  })

  it('deletes via DELETE and accepts 204', async () => {
    const { calls, source } = stubSource(() => new Response(null, { status: 204 }))
    const api = createThemesApi(source)

    await expect(api.deleteTheme('theme-abc')).resolves.toBeUndefined()
    expect(calls[0].init?.method).toBe('DELETE')
  })

  it('exports via the export endpoint with target query', async () => {
    const { calls, source } = stubSource(() =>
      jsonResponse({ id: 'theme-abc', target: 'css', fileName: 'theme-abc.css', content: ':root{}' }),
    )
    const api = createThemesApi(source)

    const result = await api.exportTheme('theme-abc', 'css')

    expect(calls[0].url).toBe('/api/themes/theme-abc/export?target=css')
    expect(result.fileName).toBe('theme-abc.css')
  })

  it('lists versions from the versions endpoint', async () => {
    const { calls, source } = stubSource(() =>
      jsonResponse([{ id: 'tv-1', themeId: 'theme-abc', version: 2, tokens: {}, createdBy: 'user-1', createdAt: '2026-07-02T00:00:00Z' }]),
    )
    const api = createThemesApi(source)

    const versions = await api.getThemeVersions('theme-abc')

    expect(calls[0].url).toBe('/api/themes/theme-abc/versions')
    expect(versions[0].version).toBe(2)
  })

  it('propagates backend error code and status through ThemeApiError (409 conflict)', async () => {
    const { source } = stubSource(() =>
      jsonResponse({ code: 'theme_version_conflict', message: 'Theme was modified by someone else.' }, 409),
    )
    const api = createThemesApi(source)

    const failure = await api.patchTheme('theme-abc', { version: 1 }).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(ThemeApiError)
    expect((failure as ThemeApiError).status).toBe(409)
    expect((failure as ThemeApiError).code).toBe('theme_version_conflict')
    expect((failure as ThemeApiError).message).toContain('modified')
  })

  it('propagates builtin_read_only (403) error code', async () => {
    const { source } = stubSource(() =>
      jsonResponse({ code: 'builtin_read_only', message: 'Built-in themes are read-only.' }, 403),
    )
    const api = createThemesApi(source)

    const failure = await api.deleteTheme('theme-abc').catch((error: unknown) => error)

    expect((failure as ThemeApiError).status).toBe(403)
    expect((failure as ThemeApiError).code).toBe('builtin_read_only')
  })

  it('falls back to a generic message for non-JSON error bodies', async () => {
    const { source } = stubSource(() => new Response('bad gateway', { status: 502 }))
    const api = createThemesApi(source)

    const failure = await api.getTheme('theme-abc').catch((error: unknown) => error)

    expect((failure as ThemeApiError).status).toBe(502)
    expect((failure as ThemeApiError).code).toBe('')
    expect((failure as ThemeApiError).message).toContain('502')
  })

  it('rejects ids that are not valid API path segments', async () => {
    const { source } = stubSource(() => jsonResponse(themeRecord()))
    const api = createThemesApi(source)

    await expect(api.getTheme('../evil')).rejects.toBeInstanceOf(TypeError)
  })
})
