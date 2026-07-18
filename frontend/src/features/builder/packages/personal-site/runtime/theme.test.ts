// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  SEMANTIC_THEME_TOKENS,
  validatePersonalSiteCatalog,
  type PersonalEffectDescriptor,
} from '../catalog/types'
import { PERSONAL_PAGES } from '../catalog/pages'
import { clonePersonalPresetContent, PERSONAL_PRESETS } from '../catalog/presets'
import {
  getPersonalTheme,
  PERSONAL_THEMES,
  PERSONAL_THEME_IDS,
} from '../catalog/themes'
import {
  safeDeepCloneCatalogValue,
  safeDeepFreezeCatalogValue,
} from '../catalog/safeValue'
import {
  applyTheme,
  createVisitorThemePreference,
  FOLLOW_SYSTEM_THEME,
  resolveVisitorTheme,
  themeTokenCssVariable,
} from './theme'

const themesCss = readFileSync(resolve(
  process.cwd(),
  'src/features/builder/packages/personal-site/runtime/themes.css',
), 'utf8')

const EXPECTED_THEME_IDS = [
  'editorial-minimal',
  'digital-studio',
  'creative-gallery',
  'dark-terminal',
  'mist-blue-porcelain',
  'citrus-grid',
  'botanical-calm',
  'lavender-glass',
] as const

const EXPECTED_THEME_TOKENS = [
  'colorCanvas',
  'colorSurface',
  'colorElevated',
  'colorText',
  'colorMuted',
  'colorBorder',
  'colorAccent',
  'colorFocus',
  'fontDisplay',
  'fontBody',
  'fontMono',
  'typeScale',
  'spaceScale',
  'spaceXs',
  'spaceSm',
  'spaceMd',
  'spaceLg',
  'spaceXl',
  'containerContent',
  'containerWide',
  'radiusControl',
  'radiusCard',
  'radiusPill',
  'borderWidth',
  'borderStyle',
  'shadowCard',
  'shadowElevated',
  'shadowFocus',
  'cardPadding',
  'cardGap',
  'cardBackdropFilter',
  'imageRadius',
  'imageFilter',
  'imageAspectRatio',
  'motionDuration',
  'motionIntensity',
] as const

function hexToRgb(value: string): [number, number, number] {
  expect(value).toMatch(/^#[0-9a-f]{6}$/i)
  return [1, 3, 5].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16)) as [number, number, number]
}

function contrastRatio(foreground: string, background: string): number {
  const luminance = (value: string): number => {
    const channels = hexToRgb(value).map((channel) => {
      const normalized = channel / 255
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4
    })
    return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722
  }
  const first = luminance(foreground)
  const second = luminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

describe('personal-site public theme catalog', () => {
  it('locks the preset IDs, real routes, and eight approved theme IDs', () => {
    expect(PERSONAL_PRESETS.map((item) => item.id)).toEqual([
      'technical-leader',
      'indie-maker',
      'design-engineer',
    ])
    expect(PERSONAL_PAGES.map((item) => item.route)).toEqual([
      '/',
      '/resume',
      '/projects',
      '/projects/:slug',
      '/gallery',
      '/notes',
      '/about',
      '/contact',
    ])
    expect(PERSONAL_THEME_IDS).toEqual(EXPECTED_THEME_IDS)
    expect(PERSONAL_THEMES.map((theme) => theme.id)).toEqual(EXPECTED_THEME_IDS)
    expect(SEMANTIC_THEME_TOKENS).toEqual(EXPECTED_THEME_TOKENS)
  })

  it('keeps public catalog values immutable and returns independent editable preset content', () => {
    const theme = getPersonalTheme('editorial-minimal')!
    const first = clonePersonalPresetContent('technical-leader')
    const second = clonePersonalPresetContent('technical-leader')

    expect(Object.isFrozen(PERSONAL_THEMES)).toBe(true)
    expect(Object.isFrozen(theme)).toBe(true)
    expect(Object.isFrozen(theme.tokens)).toBe(true)
    expect(Object.isFrozen(PERSONAL_PRESETS[0]!.content)).toBe(true)
    expect(() => { (theme.tokens as Record<string, string>).colorCanvas = '#000000' }).toThrow()
    expect(() => { (PERSONAL_THEMES as unknown as unknown[]).push(theme) }).toThrow()
    expect(first).not.toBe(second)
    ;(first.profile as Record<string, unknown>).role = 'Changed locally'
    expect((second.profile as Record<string, unknown>).role).toBe('技术负责人')
    expect(resolveVisitorTheme({ saved: 'editorial-minimal', systemDark: true, project: null })).toBe('editorial-minimal')
  })

  it.each([
    ['custom prototype', Object.create({ inherited: true })],
    ['accessor', Object.defineProperty({}, 'value', { enumerable: true, get: () => 'unsafe' })],
    ['symbol', { [Symbol('unsafe')]: true }],
    ['sparse array', new Array(1)],
    ['cycle', (() => { const value: Record<string, unknown> = {}; value.self = value; return value })()],
  ])('safe catalog cloning and freezing reject %s', (_label, value) => {
    expect(() => safeDeepCloneCatalogValue(value)).toThrow()
    expect(() => safeDeepFreezeCatalogValue(value)).toThrow()
  })

  it('clones only stable array data descriptors and never executes poisoned properties', () => {
    let poisonExecutions = 0
    const readPoison = new Proxy([1, 2], {
      get: () => {
        poisonExecutions += 1
        throw new Error('input property read')
      },
    })
    const clonedReadPoison = safeDeepCloneCatalogValue(readPoison)
    const frozenReadPoison = safeDeepFreezeCatalogValue(readPoison)
    expect(clonedReadPoison).toEqual([1, 2])
    expect(frozenReadPoison).toEqual([1, 2])
    expect(Object.is(frozenReadPoison, readPoison)).toBe(false)
    expect(Object.isFrozen(frozenReadPoison)).toBe(true)
    expect(poisonExecutions).toBe(0)

    const poisoned = [1, 2] as unknown[] & Record<PropertyKey, unknown>
    Object.defineProperty(poisoned, 'map', {
      configurable: true,
      get: () => {
        poisonExecutions += 1
        throw new Error('map poison executed')
      },
    })
    Object.defineProperty(poisoned, Symbol.iterator, {
      configurable: true,
      get: () => {
        poisonExecutions += 1
        throw new Error('iterator poison executed')
      },
    })

    expect(() => safeDeepCloneCatalogValue(poisoned)).toThrow(/array property|symbol/i)
    expect(() => safeDeepFreezeCatalogValue(poisoned)).toThrow(/array property|symbol/i)
    expect(poisonExecutions).toBe(0)

    const indexAccessor = [1]
    Object.defineProperty(indexAccessor, '0', {
      configurable: true,
      enumerable: true,
      get: () => {
        poisonExecutions += 1
        throw new Error('index poison executed')
      },
    })
    expect(() => safeDeepCloneCatalogValue(indexAccessor)).toThrow(/data property/i)
    expect(poisonExecutions).toBe(0)

    const functionInjection = [1] as unknown[] & { injected?: () => void }
    functionInjection.injected = () => { poisonExecutions += 1 }
    expect(() => safeDeepCloneCatalogValue(functionInjection)).toThrow(/array property|unsupported/i)
    expect(poisonExecutions).toBe(0)
  })

  it('provides complete valid descriptors for every light and dark theme', () => {
    const referencedEffects = [...new Set(
      PERSONAL_THEMES.flatMap((theme) =>
        theme.backgroundEffect === null ? [] : [theme.backgroundEffect],
      ),
    )].map((id): PersonalEffectDescriptor => ({
      id,
      runtime: id === 'particle-field' || id === 'shader-gradient' || id === 'image-distortion'
        ? 'webgl'
        : 'motion',
      compatibleComponents: [],
      conflicts: [],
      fallback: 'Static semantic background',
      performanceTier: 1,
    }))

    expect(() => validatePersonalSiteCatalog({
      packageId: 'personal-site',
      packageVersion: '1.0.0',
      presets: [...PERSONAL_PRESETS],
      pages: [...PERSONAL_PAGES],
      themes: [...PERSONAL_THEMES],
      effects: referencedEffects,
    }, {
      knownComponentIds: new Set(),
      allowedEffectsByComponent: new Map(),
    })).not.toThrow()

    expect(new Set(PERSONAL_THEMES.map((theme) => theme.mode))).toEqual(
      new Set(['light', 'dark']),
    )
    for (const theme of PERSONAL_THEMES) {
      expect(Object.keys(theme.tokens)).toEqual([...SEMANTIC_THEME_TOKENS])
      expect(Number.isFinite(theme.motionScale)).toBe(true)
      expect(theme.motionScale).toBeGreaterThanOrEqual(0)
    }
  })

  it('maps every documented token value in every explicit theme scope', () => {
    for (const theme of PERSONAL_THEMES) {
      const themeId = theme.id
      const scopeStart = themesCss.indexOf(`[data-theme="${themeId}"]`)
      expect(scopeStart).toBeGreaterThanOrEqual(0)
      const scopeEnd = themesCss.indexOf('\n}', scopeStart)
      const scope = themesCss.slice(scopeStart, scopeEnd)
      for (const token of SEMANTIC_THEME_TOKENS) {
        expect(scope).toContain(
          `${themeTokenCssVariable(token)}: ${theme.tokens[token]};`,
        )
      }
      expect(scope).toContain(`--personal-motion-scale: ${theme.motionScale};`)
      expect(scope).toContain(
        `--personal-background-effect: ${theme.backgroundEffect ?? 'none'};`,
      )
    }
  })
})

describe('personal-site visitor theme runtime', () => {
  it('tracks system changes only in follow-system mode and removes the listener on explicit selection and dispose', () => {
    const root = document.createElement('main')
    let matches = false
    const listeners = new Set<(event: { matches: boolean }) => void>()
    const systemColorScheme = {
      get matches() { return matches },
      addEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => listeners.add(listener),
      removeEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
    }
    const storage = {
      getItem: () => FOLLOW_SYSTEM_THEME,
      setItem: () => { throw new Error('storage unavailable') },
    }

    const preference = createVisitorThemePreference({
      root,
      storage,
      projectThemeId: 'citrus-grid',
      systemDark: false,
      systemColorScheme,
    })
    expect(preference.preference).toBe(FOLLOW_SYSTEM_THEME)
    expect(preference.themeId).toBe('editorial-minimal')
    expect(listeners.size).toBe(1)

    matches = true
    for (const listener of listeners) listener({ matches })
    expect(preference.themeId).toBe('dark-terminal')
    expect(root.dataset.theme).toBe('dark-terminal')

    preference.select('botanical-calm')
    expect(preference.themeId).toBe('botanical-calm')
    expect(listeners.size).toBe(0)
    preference.select(FOLLOW_SYSTEM_THEME)
    expect(preference.themeId).toBe('dark-terminal')
    expect(listeners.size).toBe(1)

    preference.dispose()
    expect(listeners.size).toBe(0)
  })

  it('retries an exceptional follow-system listener removal on repeated dispose', () => {
    const root = document.createElement('main')
    const listeners = new Set<(event: { matches: boolean }) => void>()
    let removalAttempts = 0
    const systemColorScheme = {
      matches: false,
      addEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => listeners.add(listener),
      removeEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => {
        removalAttempts += 1
        if (removalAttempts === 1) throw new Error('transient host cleanup failure')
        listeners.delete(listener)
      },
    }
    const preference = createVisitorThemePreference({
      root,
      storage: {
        getItem: () => FOLLOW_SYSTEM_THEME,
        setItem: () => {},
      },
      projectThemeId: 'citrus-grid',
      systemDark: false,
      systemColorScheme,
    })
    expect(listeners.size).toBe(1)

    preference.dispose()
    expect(removalAttempts).toBe(1)
    expect(listeners.size).toBe(1)

    preference.dispose()
    expect(removalAttempts).toBe(2)
    expect(listeners.size).toBe(0)
  })

  it('cleans up when follow-system registration installs the listener before throwing', () => {
    const root = document.createElement('main')
    const listeners = new Set<(event: { matches: boolean }) => void>()
    let removalAttempts = 0
    const systemColorScheme = {
      matches: false,
      addEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => {
        listeners.add(listener)
        throw new Error('host threw after registration')
      },
      removeEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => {
        removalAttempts += 1
        listeners.delete(listener)
      },
    }
    const preference = createVisitorThemePreference({
      root,
      storage: { getItem: () => FOLLOW_SYSTEM_THEME, setItem: () => {} },
      projectThemeId: 'citrus-grid',
      systemDark: false,
      systemColorScheme,
    })
    expect(listeners.size).toBe(1)

    preference.dispose()
    expect(removalAttempts).toBe(1)
    expect(listeners.size).toBe(0)
    preference.dispose()
    expect(removalAttempts).toBe(1)
  })

  it('keeps current-session switching available when storage reads and writes throw', () => {
    const root = document.createElement('main')
    const preference = createVisitorThemePreference({
      root,
      storage: {
        getItem: () => { throw new Error('blocked read') },
        setItem: () => { throw new Error('blocked write') },
      },
      projectThemeId: 'citrus-grid',
      systemDark: false,
    })

    expect(preference.themeId).toBe('citrus-grid')
    expect(() => preference.select('dark-terminal')).not.toThrow()
    expect(preference.preference).toBe('dark-terminal')
    expect(preference.themeId).toBe('dark-terminal')
    preference.dispose()
  })

  it('uses explicit, system, project, then safe theme precedence', () => {
    expect(resolveVisitorTheme({ saved: 'dark-terminal', systemDark: false, project: 'citrus-grid' })).toBe('dark-terminal')
    expect(resolveVisitorTheme({ saved: 'follow-system', systemDark: true, project: 'citrus-grid' })).toBe('dark-terminal')
    expect(resolveVisitorTheme({ saved: 'follow-system', systemDark: false, project: 'dark-terminal' })).toBe('editorial-minimal')
    expect(resolveVisitorTheme({ saved: 'unknown', systemDark: false, project: 'citrus-grid' })).toBe('citrus-grid')
    expect(resolveVisitorTheme({ saved: 'unknown', systemDark: false, project: 'unknown' })).toBe('editorial-minimal')
  })

  it('treats missing and invalid saved values as absent without losing a valid project theme', () => {
    expect(resolveVisitorTheme({ saved: null, systemDark: true, project: 'lavender-glass' })).toBe('lavender-glass')
    expect(resolveVisitorTheme({ saved: '', systemDark: true, project: 'botanical-calm' })).toBe('botanical-calm')
    expect(resolveVisitorTheme({ saved: ' follow-system ', systemDark: true, project: 'botanical-calm' })).toBe('botanical-calm')
  })

  it('applies only the root theme attribute and documented CSS variables', () => {
    const root = document.createElement('main')
    root.setAttribute('aria-label', 'Personal site')

    applyTheme(root, 'citrus-grid')

    expect(root.dataset.theme).toBe('citrus-grid')
    expect(root.getAttribute('aria-label')).toBe('Personal site')
    expect(root.style.length).toBe(SEMANTIC_THEME_TOKENS.length + 2)
    for (const token of SEMANTIC_THEME_TOKENS) {
      expect(root.style.getPropertyValue(themeTokenCssVariable(token))).toBe(
        PERSONAL_THEMES[5]!.tokens[token],
      )
    }
    expect(root.style.getPropertyValue('--personal-motion-scale')).toBe('0.85')
    expect(root.style.getPropertyValue('--personal-background-effect')).toBe('kinetic-heading')
  })

  it('validates the complete application before touching the DOM', () => {
    const root = document.createElement('main')
    root.dataset.theme = 'host-theme'
    root.style.setProperty('--personal-color-canvas', 'hotpink', 'important')
    const original = root.getAttribute('style')
    const unsafeInputs = [
      'unknown',
      '',
      Symbol('theme'),
      { id: 'editorial-minimal', extra: true },
      Object.defineProperty({}, 'id', { get: () => 'editorial-minimal' }),
      new Proxy({}, { get: () => { throw new Error('proxy accessed') } }),
    ]

    for (const input of unsafeInputs) {
      expect(() => applyTheme(root, input as never)).toThrow()
      expect(root.dataset.theme).toBe('host-theme')
      expect(root.getAttribute('style')).toBe(original)
    }
  })

  it('owns cleanup across consecutive themes and preserves pre-existing root values', () => {
    const root = document.createElement('main')
    root.dataset.theme = 'host-theme'
    root.style.setProperty('--personal-color-canvas', 'hotpink', 'important')
    root.style.setProperty('--host-only', '42px')

    const first = applyTheme(root, 'editorial-minimal')
    const second = applyTheme(root, 'dark-terminal')
    first.dispose()
    expect(root.dataset.theme).toBe('dark-terminal')

    second.dispose()
    expect(root.dataset.theme).toBe('host-theme')
    expect(root.style.getPropertyValue('--personal-color-canvas')).toBe('hotpink')
    expect(root.style.getPropertyPriority('--personal-color-canvas')).toBe('important')
    expect(root.style.getPropertyValue('--host-only')).toBe('42px')
    expect(root.style.getPropertyValue('--personal-color-text')).toBe('')
    second.dispose()
  })

  it('leaves externally claimed attributes and individual variables untouched on cleanup', () => {
    const root = document.createElement('main')
    root.dataset.theme = 'host-theme'
    root.style.setProperty('--personal-color-text', 'host-text')
    const application = applyTheme(root, 'editorial-minimal')

    root.dataset.theme = 'external-theme'
    root.style.setProperty('--personal-color-canvas', 'external-canvas', 'important')
    application.dispose()

    expect(root.dataset.theme).toBe('external-theme')
    expect(root.style.getPropertyValue('--personal-color-canvas')).toBe('external-canvas')
    expect(root.style.getPropertyPriority('--personal-color-canvas')).toBe('important')
    expect(root.style.getPropertyValue('--personal-color-text')).toBe('host-text')
    expect(root.style.getPropertyValue('--personal-color-surface')).toBe('')
  })

  it('preserves all externally claimed variables through multilayer inverse cleanup', () => {
    const root = document.createElement('main')
    root.dataset.theme = 'host-theme'
    root.style.setProperty('--personal-color-text', 'host-text')
    const first = applyTheme(root, 'editorial-minimal')
    const second = applyTheme(root, 'dark-terminal')

    root.dataset.theme = 'external-theme'
    for (const token of SEMANTIC_THEME_TOKENS) {
      root.style.setProperty(themeTokenCssVariable(token), `external-${token}`, 'important')
    }
    root.style.setProperty('--personal-motion-scale', '7', 'important')
    root.style.setProperty('--personal-background-effect', 'external-effect', 'important')

    first.dispose()
    second.dispose()

    expect(root.dataset.theme).toBe('external-theme')
    for (const token of SEMANTIC_THEME_TOKENS) {
      const property = themeTokenCssVariable(token)
      expect(root.style.getPropertyValue(property)).toBe(`external-${token}`)
      expect(root.style.getPropertyPriority(property)).toBe('important')
    }
    expect(root.style.getPropertyValue('--personal-motion-scale')).toBe('7')
    expect(root.style.getPropertyValue('--personal-background-effect')).toBe('external-effect')
  })

  it('meets muted, focus, and accent contrast contracts on canvas and surface', () => {
    for (const theme of PERSONAL_THEMES) {
      for (const background of [theme.tokens.colorCanvas, theme.tokens.colorSurface]) {
        expect(contrastRatio(theme.tokens.colorMuted, background), `${theme.id} muted`).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(theme.tokens.colorFocus, background), `${theme.id} focus`).toBeGreaterThanOrEqual(3)
        expect(contrastRatio(theme.tokens.colorAccent, background), `${theme.id} accent`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
