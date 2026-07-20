// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import type { ThemeRecord } from './types'
import {
  buildThemeV2Document,
  derivePrimaryScale,
  flattenThemeV2Tokens,
  parseThemeV2Document,
  themeContentHash,
  themeOptionFromRecord,
  wrapV1TokensAsThemeV2,
  THEME_V2_SCHEMA,
  type ThemeV2Document,
} from './v2'

const V1_TOKENS: Record<string, string> = {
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
  primary600: '#1f54c8',
  // v1 扩展键不进入 v2 包装：
  surfaceElevated: '#ffffff',
  onPrimary: '#ffffff',
  success: '#16a34a',
}

function sampleDocument(): ThemeV2Document {
  return {
    schema: THEME_V2_SCHEMA,
    color: { primary: {}, neutral: {}, semantic: {} },
    semantic: { light: { ...V1_TOKENS } },
  }
}

describe('wrapV1TokensAsThemeV2', () => {
  it('moves the 12 semantic keys into semantic.light and primary steps into color.primary', () => {
    const document = wrapV1TokensAsThemeV2(V1_TOKENS)

    expect(document.schema).toBe(THEME_V2_SCHEMA)
    expect(document.semantic.light.accent).toBe('#2563eb')
    expect(document.semantic.light.fontBody).toBe('Inter, sans-serif')
    expect(Object.keys(document.semantic.light)).toHaveLength(12)
    expect(document.color.primary).toEqual({ '500': '#2563eb', '600': '#1f54c8' })
    // v1 扩展键被丢弃，与后端 ThemeV2DocumentFromV1Tokens 一致。
    expect(document.semantic.light.surfaceElevated).toBeUndefined()
    expect(document.semantic.light.success).toBeUndefined()
  })

  it('trims and skips empty values', () => {
    const document = wrapV1TokensAsThemeV2({ accent: '  #2563eb  ', bg: '   ' })
    expect(document.semantic.light.accent).toBe('#2563eb')
    expect(document.semantic.light.bg).toBeUndefined()
  })
})

describe('parseThemeV2Document', () => {
  it('parses a valid document and preserves optional sections', () => {
    const raw = {
      schema: THEME_V2_SCHEMA,
      color: { primary: { '500': '#2563EB' }, neutral: {}, semantic: { success: '#16a34a' } },
      semantic: { light: { ...V1_TOKENS }, dark: { bg: '#0f172a' } },
      typography: { fontBody: 'Inter', scaleRatio: 1.2 },
      space: { unit: 4 },
      radius: { sm: '4px' },
      elevation: { low: '0 1px 2px rgb(0 0 0 / 8%)' },
      motion: { durationFast: '120ms' },
    }

    const document = parseThemeV2Document(raw)

    expect(document).not.toBeNull()
    expect(document?.color.primary['500']).toBe('#2563EB')
    expect(document?.color.semantic.success).toBe('#16a34a')
    expect(document?.semantic.dark?.bg).toBe('#0f172a')
    expect(document?.typography?.scaleRatio).toBe(1.2)
    expect(document?.space?.unit).toBe(4)
    expect(document?.radius?.sm).toBe('4px')
    expect(document?.motion?.durationFast).toBe('120ms')
  })

  it('returns null for non-v2 payloads', () => {
    expect(parseThemeV2Document(null)).toBeNull()
    expect(parseThemeV2Document({ schema: 'theme/v1' })).toBeNull()
    expect(parseThemeV2Document({ schema: THEME_V2_SCHEMA, semantic: { light: {} } })).toBeNull()
    expect(parseThemeV2Document('theme/v2')).toBeNull()
  })
})

describe('derivePrimaryScale', () => {
  it('matches the backend mix ratios for #2563eb', () => {
    expect(derivePrimaryScale('#2563eb')).toEqual({
      '50': '#f0f4fe',
      '100': '#dee8fc',
      '200': '#bed0f9',
      '300': '#92b1f5',
      '400': '#5c8af0',
      '500': '#2563eb',
      '600': '#1f54c8',
      '700': '#1a45a5',
      '800': '#143681',
      '900': '#0f285e',
    })
  })

  it('normalizes 500 to lowercase hex and falls back to raw input when invalid', () => {
    expect(derivePrimaryScale('#2563EB')['500']).toBe('#2563eb')
    const invalid = derivePrimaryScale('not-a-color')
    expect(invalid['500']).toBe('not-a-color')
    expect(invalid['50']).toBe('not-a-color')
  })
})

describe('flattenThemeV2Tokens', () => {
  it('keeps the 12 semantic keys and derives the primary scale from accent', () => {
    const tokens = flattenThemeV2Tokens(sampleDocument())

    expect(tokens.bg).toBe('#f8fafc')
    expect(tokens.fontBody).toBe('Inter, sans-serif')
    expect(tokens.primary500).toBe('#2563eb')
    expect(tokens.primary50).toBe('#f0f4fe')
    expect(tokens.primary900).toBe('#0f285e')
  })

  it('applies explicit color.primary overrides after deriving (normalized lowercase)', () => {
    const document = sampleDocument()
    document.color.primary = { '600': '#ABCDEF', '950': '#111111', bogus: '#000000' }

    const tokens = flattenThemeV2Tokens(document)

    expect(tokens.primary600).toBe('#abcdef')
    expect(tokens.primary950).toBe('#111111')
    expect(tokens.primarybogus).toBeUndefined()
    expect(tokens.primary500).toBe('#2563eb')
  })

  it('expands extra color.semantic colors and skips the 12 keys', () => {
    const document = sampleDocument()
    document.color.semantic = {
      success: '#16A34A',
      warning: '#d97706',
      accent: '#ff0000',
      radius: '999px',
      'not-a-color-key': 'blue',
    }

    const tokens = flattenThemeV2Tokens(document)

    expect(tokens.success).toBe('#16a34a')
    expect(tokens.warning).toBe('#d97706')
    // 12 键以 semantic.light 为准；radius 等非颜色键不展开；非法 hex 跳过。
    expect(tokens.accent).toBe('#2563eb')
    expect(tokens.radius).toBe('8px')
    expect(tokens['not-a-color-key']).toBeUndefined()
  })
})

describe('themeContentHash', () => {
  it('is stable regardless of object key order', () => {
    const first = themeContentHash('Sky', { a: '1', b: '2', nested: { x: true, y: [1, 2] } })
    const second = themeContentHash('Sky', { b: '2', nested: { y: [1, 2], x: true }, a: '1' })
    expect(first).toBe(second)
  })

  it('changes with name or token content', () => {
    const base = themeContentHash('Sky', { accent: '#2563eb' })
    expect(themeContentHash('sky', { accent: '#2563eb' })).not.toBe(base)
    expect(themeContentHash('Sky', { accent: '#1d4ed8' })).not.toBe(base)
  })
})

describe('themeOptionFromRecord', () => {
  it('maps a record to a v1-shaped ThemeOption with flattened tokens', () => {
    const record: ThemeRecord = {
      id: 'theme-abc',
      ownerId: 'user-1',
      name: 'Sky',
      description: 'Sky theme',
      mode: 'light',
      visibility: 'public',
      type: 'builtin',
      tags: ['blue'],
      tokens: sampleDocument(),
      componentLibraries: ['element-plus', 'naive-ui'],
      seedColor: '#2563eb',
      version: 2,
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-07-02T00:00:00Z',
    }

    const option = themeOptionFromRecord(record)

    expect(option.id).toBe('theme-abc')
    expect(option.label).toBe('Sky')
    expect(option.componentLibrary).toBe('element-plus')
    expect(option.componentLibraries).toEqual(['element-plus', 'naive-ui'])
    expect(option.tokens.accent).toBe('#2563eb')
    expect(option.tokens.primary500).toBe('#2563eb')
    expect(option.tokensV2).not.toBeNull()
  })

  it('returns empty tokens for non-v2 records', () => {
    const record = { tokens: { legacy: 'map' } } as unknown as ThemeRecord
    record.name = 'Legacy'
    record.componentLibraries = []
    record.tags = []

    const option = themeOptionFromRecord(record)

    expect(option.tokens).toEqual({})
    expect(option.tokensV2).toBeNull()
  })
})

describe('buildThemeV2Document', () => {
  it('round-trips a draft into a stable document object', () => {
    const document = buildThemeV2Document(sampleDocument())
    expect(document.schema).toBe(THEME_V2_SCHEMA)
    expect(document.semantic.light.accent).toBe('#2563eb')
    expect(parseThemeV2Document(document)).not.toBeNull()
  })
})
