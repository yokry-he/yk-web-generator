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
import { PERSONAL_PRESETS } from '../catalog/presets'
import { PERSONAL_THEMES, PERSONAL_THEME_IDS } from '../catalog/themes'
import { applyTheme, resolveVisitorTheme, themeTokenCssVariable } from './theme'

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

    applyTheme(root, PERSONAL_THEMES[5]!)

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
})
