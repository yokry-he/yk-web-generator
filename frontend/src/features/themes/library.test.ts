// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

import { useThemeLibrary } from './library'
import { LEGACY_CUSTOM_THEMES_STORAGE_KEY, type StorageLike } from './migrate'
import type { ThemesApi } from './api'
import type { ThemeCreatePayload, ThemeRecord } from './types'
import { wrapV1TokensAsThemeV2 } from './v2'

const V2_DOC = {
  schema: 'theme/v2',
  color: { primary: { '600': '#1f54c8' }, neutral: {}, semantic: {} },
  semantic: {
    light: {
      bg: '#f8fafc',
      surface: '#ffffff',
      ink: '#0f172a',
      muted: '#475569',
      line: '#e2e8f0',
      accent: '#2563eb',
      accent2: '#1d4ed8',
      focus: '#93c5fd',
      danger: '#b42318',
      radius: '8px',
      shadow: '0 18px 50px rgb(24 33 29 / 10%)',
      fontBody: 'Inter, sans-serif',
    },
  },
}

function record(overrides: Record<string, unknown> = {}): ThemeRecord {
  return {
    id: 'theme-sky',
    ownerId: 'user-1',
    name: 'Sky',
    description: 'Sky theme',
    mode: 'light',
    visibility: 'public',
    type: 'builtin',
    tags: ['blue'],
    tokens: V2_DOC,
    componentLibraries: ['element-plus'],
    seedColor: '#2563eb',
    version: 2,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-02T00:00:00Z',
    ...overrides,
  }
}

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = { ...initial }
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    removeItem: (key) => {
      delete data[key]
    },
  }
}

function stubApi(overrides: Partial<ThemesApi> = {}): ThemesApi {
  return {
    listThemes: vi.fn(async () => [record()]),
    getTheme: vi.fn(async () => record()),
    createTheme: vi.fn(async (payload: ThemeCreatePayload) =>
      record({ id: 'theme-created', type: 'custom', ownerId: 'user-2', parentId: payload.parentId, name: payload.name || 'Sky copy' }),
    ),
    patchTheme: vi.fn(async () => record({ version: 3 })),
    deleteTheme: vi.fn(async () => undefined),
    exportTheme: vi.fn(async () => ({ id: 'theme-sky', target: 'css', fileName: 'theme-sky.css', content: ':root{}' })),
    getThemeVersions: vi.fn(async () => []),
    ...overrides,
  }
}

const dummySource = { request: vi.fn() }

describe('useThemeLibrary', () => {
  it('loads records and maps them to flattened ThemeOptions', async () => {
    const library = useThemeLibrary({ source: dummySource, api: stubApi(), storage: memoryStorage() })

    await library.refresh()

    expect(library.status.value).toBe('ready')
    expect(library.records.value).toHaveLength(1)
    const option = library.themeOptions.value[0]
    expect(option.id).toBe('theme-sky')
    expect(option.label).toBe('Sky')
    expect(option.tokens.accent).toBe('#2563eb')
    // 拍平：accent 派生色阶 + 显式 600 覆盖。
    expect(option.tokens.primary50).toBe('#f0f4fe')
    expect(option.tokens.primary600).toBe('#1f54c8')
    expect(option.ownerId).toBe('user-1')
    expect(option.version).toBe(2)
  })

  it('runs the localStorage migration once after the first successful load', async () => {
    const legacy = [{ id: 'c1', label: 'Brand', description: '', mode: 'light', type: 'custom', tokens: { accent: '#2563eb' }, tags: [] }]
    const storage = memoryStorage({ [LEGACY_CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify(legacy) })
    const api = stubApi()
    const library = useThemeLibrary({ source: dummySource, api, storage })

    await library.refresh()
    await library.refresh()

    expect(api.createTheme).toHaveBeenCalledTimes(1)
    const payload = (api.createTheme as ReturnType<typeof vi.fn>).mock.calls[0][0] as ThemeCreatePayload
    expect(payload.name).toBe('Brand')
    expect(payload.tokens).toEqual(wrapV1TokensAsThemeV2({ accent: '#2563eb' }))
    expect(library.migration.value?.migrated).toHaveLength(1)
    expect(storage.data[LEGACY_CUSTOM_THEMES_STORAGE_KEY]).toBeUndefined()
    // 迁移后重新拉取列表。
    expect((api.listThemes as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('does not run migration when the first load fails', async () => {
    const storage = memoryStorage({ [LEGACY_CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([{ label: 'Brand', tokens: {} }]) })
    const api = stubApi({ listThemes: vi.fn(async () => { throw new Error('boom') }) })
    const library = useThemeLibrary({ source: dummySource, api, storage })

    await library.refresh()

    expect(library.status.value).toBe('error')
    expect(library.error.value).toContain('boom')
    expect(api.createTheme).not.toHaveBeenCalled()
    expect(storage.data[LEGACY_CUSTOM_THEMES_STORAGE_KEY]).toBeDefined()
  })

  it('clones a theme via parentId-only create and refreshes', async () => {
    const api = stubApi()
    const library = useThemeLibrary({ source: dummySource, api, storage: memoryStorage() })

    const created = await library.cloneTheme('theme-sky')

    expect(api.createTheme).toHaveBeenCalledWith({ parentId: 'theme-sky' })
    expect(created.id).toBe('theme-created')
    expect(api.listThemes).toHaveBeenCalled()
  })

  it('deletes a theme and refreshes', async () => {
    const api = stubApi()
    const library = useThemeLibrary({ source: dummySource, api, storage: memoryStorage() })

    await library.deleteTheme('theme-sky')

    expect(api.deleteTheme).toHaveBeenCalledWith('theme-sky')
    expect(api.listThemes).toHaveBeenCalled()
  })
})
