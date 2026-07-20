// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

import { ThemeApiError, type ThemesApi } from './api'
import { createThemeEditorModel } from './editorModel'
import type { ThemeCreatePayload, ThemePatchPayload, ThemeRecord } from './types'

const V2_DOC = {
  schema: 'theme/v2',
  color: { primary: {}, neutral: {}, semantic: {} },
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
    id: 'theme-mine',
    ownerId: 'user-1',
    name: 'My Theme',
    description: 'Mine',
    mode: 'light',
    visibility: 'private',
    type: 'custom',
    tags: [],
    tokens: V2_DOC,
    componentLibraries: ['element-plus'],
    seedColor: '#2563eb',
    version: 2,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-02T00:00:00Z',
    ...overrides,
  }
}

function stubApi(overrides: Partial<ThemesApi> = {}): ThemesApi {
  return {
    listThemes: vi.fn(async () => []),
    getTheme: vi.fn(async () => record()),
    createTheme: vi.fn(async (payload: ThemeCreatePayload) =>
      record({ id: 'theme-created', name: payload.name || 'My Theme copy', version: 1, parentId: payload.parentId }),
    ),
    patchTheme: vi.fn(async (_id: string, payload: ThemePatchPayload) =>
      record({ name: payload.name ?? 'My Theme', tokens: payload.tokens ?? V2_DOC, version: (payload.version ?? 2) + 1 }),
    ),
    deleteTheme: vi.fn(async () => undefined),
    exportTheme: vi.fn(async (_id: string, target: string) => ({ id: 'theme-mine', target, fileName: 'theme-mine.css', content: ':root{}' })),
    getThemeVersions: vi.fn(async () => []),
    ...overrides,
  }
}

function makeModel(api: ThemesApi, options: { themeId?: string; currentUserId?: string } = {}) {
  const navigations: Array<{ path: string; replace?: boolean }> = []
  const model = createThemeEditorModel({
    api,
    themeId: options.themeId ?? 'theme-mine',
    currentUserId: options.currentUserId ?? 'user-1',
    navigate: (path, navOptions) => navigations.push({ path, replace: navOptions?.replace }),
  })
  return { model, navigations }
}

describe('createThemeEditorModel · edit mode', () => {
  it('loads the record into an editable draft and PATCHes with optimistic-lock version', async () => {
    const api = stubApi()
    const { model } = makeModel(api)

    await model.load()

    expect(model.status.value).toBe('ready')
    expect(model.readonly.value).toBe(false)
    expect(model.dirty.value).toBe(false)
    expect(model.meta.name).toBe('My Theme')
    expect(model.draft.value?.semantic.light.accent).toBe('#2563eb')

    model.setSemanticValue('accent', '#ff6600')
    expect(model.dirty.value).toBe(true)
    expect(model.flatTokens.value.primary500).toBe('#ff6600')

    const saved = await model.save()

    expect(saved).toBe(true)
    expect(api.patchTheme).toHaveBeenCalledWith('theme-mine', expect.objectContaining({ version: 2, name: 'My Theme' }))
    const patchPayload = (api.patchTheme as ReturnType<typeof vi.fn>).mock.calls[0][1] as ThemePatchPayload
    expect((patchPayload.tokens as typeof V2_DOC).semantic.light.accent).toBe('#ff6600')
    expect(model.record.value?.version).toBe(3)
    expect(model.dirty.value).toBe(false)
  })

  it('enters conflict state on theme_version_conflict and reload resets the draft', async () => {
    const api = stubApi({
      patchTheme: vi.fn(async () => {
        throw new ThemeApiError(409, 'theme_version_conflict', 'Theme was modified by someone else.')
      }),
    })
    const { model } = makeModel(api)
    await model.load()

    model.setSemanticValue('accent', '#ff6600')
    const saved = await model.save()

    expect(saved).toBe(false)
    expect(model.conflict.value).toBe(true)

    await model.reload()

    expect(model.conflict.value).toBe(false)
    expect(model.draft.value?.semantic.light.accent).toBe('#2563eb')
    expect(model.dirty.value).toBe(false)
  })

  it('treats builtin themes as readonly: edits and saves are blocked, clone flow works', async () => {
    const api = stubApi({ getTheme: vi.fn(async () => record({ id: 'theme-sky', type: 'builtin', ownerId: 'system' })) })
    const { model, navigations } = makeModel(api, { themeId: 'theme-sky' })

    await model.load()

    expect(model.readonly.value).toBe(true)
    model.setSemanticValue('accent', '#ff6600')
    expect(model.draft.value?.semantic.light.accent).toBe('#2563eb')
    expect(await model.save()).toBe(false)
    expect(api.patchTheme).not.toHaveBeenCalled()

    await model.cloneAndEdit()

    expect(api.createTheme).toHaveBeenCalledWith({ parentId: 'theme-sky' })
    expect(navigations[0]).toEqual({ path: '/themes/theme-created/edit', replace: undefined })
  })

  it('treats themes owned by someone else as readonly', async () => {
    const api = stubApi({ getTheme: vi.fn(async () => record({ ownerId: 'user-2' })) })
    const { model } = makeModel(api)

    await model.load()

    expect(model.readonly.value).toBe(true)
    expect(await model.save()).toBe(false)
  })

  it('surfaces load failures as error state', async () => {
    const api = stubApi({
      getTheme: vi.fn(async () => {
        throw new ThemeApiError(404, 'theme_not_found', 'Theme not found.')
      }),
    })
    const { model } = makeModel(api)

    await model.load()

    expect(model.status.value).toBe('error')
    expect(model.error.value).toContain('not found')
  })

  it('exports only saved themes and stores the result', async () => {
    const api = stubApi()
    const { model } = makeModel(api)
    await model.load()

    await model.runExport()

    expect(api.exportTheme).toHaveBeenCalledWith('theme-mine', 'css')
    expect(model.exportResult.value?.fileName).toBe('theme-mine.css')
  })
})

describe('createThemeEditorModel · create mode', () => {
  it('builds the initial draft from the seed color and POSTs on first save', async () => {
    const api = stubApi()
    const { model, navigations } = makeModel(api, { themeId: 'new' })

    await model.load()

    expect(model.isNew.value).toBe(true)
    expect(model.status.value).toBe('ready')
    expect(model.draft.value?.semantic.light.accent).toMatch(/^#[0-9a-f]{6}$/)
    // 拍平后语义键原样保留，且色阶键齐全。
    expect(model.flatTokens.value.accent).toBe(model.draft.value?.semantic.light.accent)
    expect(model.flatTokens.value.primary500).toMatch(/^#[0-9a-f]{6}$/)

    model.meta.name = 'Fresh Theme'
    model.setSemanticValue('accent', '#123456')
    const saved = await model.save()

    expect(saved).toBe(true)
    expect(api.createTheme).toHaveBeenCalledTimes(1)
    const createPayload = (api.createTheme as ReturnType<typeof vi.fn>).mock.calls[0][0] as ThemeCreatePayload
    expect(createPayload.name).toBe('Fresh Theme')
    expect((createPayload.tokens as typeof V2_DOC).semantic.light.accent).toBe('#123456')
    expect(navigations[0]).toEqual({ path: '/themes/theme-created/edit', replace: true })

    // 保存后翻转为编辑模式：再次保存走 PATCH。
    expect(model.isNew.value).toBe(false)
    model.setSemanticValue('accent', '#654321')
    await model.save()
    expect(api.patchTheme).toHaveBeenCalledWith('theme-created', expect.objectContaining({ version: 1 }))
  })

  it('regenerates the draft when applying a new seed color', async () => {
    const api = stubApi()
    const { model } = makeModel(api, { themeId: 'new' })
    await model.load()
    const before = model.draft.value?.semantic.light.accent

    model.applySeedColor('#dc2626')

    expect(model.meta.seedColor).toBe('#dc2626')
    expect(model.draft.value?.semantic.light.accent).not.toBe(before)
  })

  it('open(id) switches the same model instance to another theme', async () => {
    const api = stubApi()
    const { model } = makeModel(api, { themeId: 'new' })
    await model.load()

    await model.open('theme-mine')

    expect(model.isNew.value).toBe(false)
    expect(model.record.value?.id).toBe('theme-mine')
    expect(model.status.value).toBe('ready')
  })
})
