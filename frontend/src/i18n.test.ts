// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'

import { bootstrapI18nLanguage, i18n, LANGUAGE_STORAGE_KEY } from './i18n'

describe('language preference bootstrap', () => {
  afterEach(() => window.localStorage.clear())

  it('strictly rejects a tampered language id and rewrites the safe default', () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, '<script>')
    expect(bootstrapI18nLanguage(window.localStorage, document)).toBe('zh-CN')
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('zh-CN')
    expect((i18n.global.locale as unknown as { value: string }).value).toBe('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('maps stored application ids to standards-compliant HTML language tags', () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en')
    expect(bootstrapI18nLanguage(window.localStorage, document)).toBe('en')
    expect(document.documentElement.lang).toBe('en-US')
  })

  it('fails safely when browser storage is unavailable', () => {
    const storage = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } } as unknown as Storage
    expect(bootstrapI18nLanguage(storage, document)).toBe('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')
  })
})
