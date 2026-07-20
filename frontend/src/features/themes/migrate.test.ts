// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

import type { ThemeOption } from '../../types'
import { migrateLegacyCustomThemes, LEGACY_CUSTOM_THEMES_STORAGE_KEY, type StorageLike } from './migrate'
import type { ThemeCreatePayload, ThemeRecord } from './types'
import { wrapV1TokensAsThemeV2 } from './v2'

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = { ...initial }
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    removeItem: (key: string) => {
      delete data[key]
    },
  }
}

function legacyTheme(overrides: Partial<ThemeOption> = {}): ThemeOption {
  return {
    id: 'custom-abc',
    label: 'Brand',
    description: 'Brand theme',
    mode: 'light',
    type: 'custom',
    seedColor: '#2563eb',
    tokens: {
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
      primary500: '#2563eb',
    },
    tags: ['brand'],
    ...overrides,
  }
}

function createdRecord(payload: ThemeCreatePayload, index: number): ThemeRecord {
  return {
    id: `theme-new-${index}`,
    ownerId: 'user-1',
    name: payload.name ?? '',
    description: payload.description ?? '',
    mode: payload.mode ?? 'light',
    visibility: payload.visibility ?? 'private',
    type: 'custom',
    tags: payload.tags ?? [],
    tokens: payload.tokens,
    componentLibraries: payload.componentLibraries ?? [],
    seedColor: payload.seedColor ?? '',
    version: 1,
    createdAt: '2026-07-20T00:00:00Z',
    updatedAt: '2026-07-20T00:00:00Z',
  }
}

function createRecorder(failOn: string[] = []) {
  const payloads: ThemeCreatePayload[] = []
  let index = 0
  const create = vi.fn(async (payload: ThemeCreatePayload): Promise<ThemeRecord> => {
    payloads.push(payload)
    if (failOn.includes(payload.name ?? '')) throw new Error('server rejected the theme')
    index += 1
    return createdRecord(payload, index)
  })
  return { create, payloads }
}

describe('migrateLegacyCustomThemes', () => {
  it('migrates every legacy theme and clears localStorage on success', async () => {
    const storage = memoryStorage({
      [LEGACY_CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([legacyTheme(), legacyTheme({ id: 'custom-def', label: 'Ocean' })]),
    })
    const { create, payloads } = createRecorder()

    const result = await migrateLegacyCustomThemes({ storage, create, existing: [] })

    expect(result.migrated).toHaveLength(2)
    expect(result.failed).toHaveLength(0)
    expect(result.cleared).toBe(true)
    expect(storage.data[LEGACY_CUSTOM_THEMES_STORAGE_KEY]).toBeUndefined()
    expect(payloads[0].name).toBe('Brand')
    expect(payloads[0].tokens).toEqual(wrapV1TokensAsThemeV2(legacyTheme().tokens))
    expect(payloads[0].visibility).toBe('private')
    expect(payloads[0].seedColor).toBe('#2563eb')
  })

  it('skips themes already present on the server (same name + tokens hash)', async () => {
    const theme = legacyTheme()
    const existing = [createdRecord({ name: theme.label, tokens: wrapV1TokensAsThemeV2(theme.tokens) }, 99)]
    const storage = memoryStorage({
      [LEGACY_CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([theme]),
    })
    const { create } = createRecorder()

    const result = await migrateLegacyCustomThemes({ storage, create, existing })

    expect(create).not.toHaveBeenCalled()
    expect(result.skippedDuplicates).toEqual(['Brand'])
    expect(result.cleared).toBe(true)
  })

  it('skips duplicates inside the legacy list itself', async () => {
    const storage = memoryStorage({
      [LEGACY_CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([legacyTheme(), legacyTheme()]),
    })
    const { create } = createRecorder()

    const result = await migrateLegacyCustomThemes({ storage, create, existing: [] })

    expect(create).toHaveBeenCalledTimes(1)
    expect(result.skippedDuplicates).toEqual(['Brand'])
  })

  it('keeps localStorage when any create fails and reports the failure', async () => {
    const storage = memoryStorage({
      [LEGACY_CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([legacyTheme(), legacyTheme({ id: 'custom-def', label: 'Broken' })]),
    })
    const { create } = createRecorder(['Broken'])

    const result = await migrateLegacyCustomThemes({ storage, create, existing: [] })

    expect(result.migrated).toHaveLength(1)
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0].name).toBe('Broken')
    expect(result.failed[0].reason).toContain('rejected')
    expect(result.cleared).toBe(false)
    expect(storage.data[LEGACY_CUSTOM_THEMES_STORAGE_KEY]).toBeDefined()
  })

  it('keeps localStorage when the payload is not parseable JSON', async () => {
    const storage = memoryStorage({ [LEGACY_CUSTOM_THEMES_STORAGE_KEY]: '{broken json' })
    const { create } = createRecorder()

    const result = await migrateLegacyCustomThemes({ storage, create, existing: [] })

    expect(create).not.toHaveBeenCalled()
    expect(result.failed).toHaveLength(1)
    expect(result.cleared).toBe(false)
    expect(storage.data[LEGACY_CUSTOM_THEMES_STORAGE_KEY]).toBe('{broken json')
  })

  it('does nothing when localStorage is empty', async () => {
    const storage = memoryStorage()
    const { create } = createRecorder()

    const result = await migrateLegacyCustomThemes({ storage, create, existing: [] })

    expect(create).not.toHaveBeenCalled()
    expect(result.migrated).toHaveLength(0)
    expect(result.cleared).toBe(false)
  })

  it('normalizes legacy tokens before comparing hashes (v1 extras do not defeat dedupe)', async () => {
    const theme = legacyTheme()
    // 服务器记录是之前迁移产生的 v2 文档；legacy tokens 带额外 v1 键（success 等），
    // 双边都经 wrap 归一后 hash 必须一致。
    const wrapped = wrapV1TokensAsThemeV2({ ...theme.tokens, success: '#16a34a', onPrimary: '#ffffff' })
    const existing = [createdRecord({ name: theme.label, tokens: wrapped }, 7)]
    const storage = memoryStorage({
      [LEGACY_CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([theme]),
    })
    const { create } = createRecorder()

    const result = await migrateLegacyCustomThemes({ storage, create, existing })

    expect(result.skippedDuplicates).toEqual(['Brand'])
    expect(create).not.toHaveBeenCalled()
  })
})
