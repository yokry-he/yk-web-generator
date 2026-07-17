import { describe, expect, it } from 'vitest'

import componentCases from '../../../../../../../backend/internal/builder/testdata/personal-site-component-cases.json'
import { createFixtureRegistry } from '../../../core/registry'
import { createBuilderFixture } from '../../../core/fixtures'
import type { BuilderNode } from '../../../core/types'
import { validateBuilderDocument } from '../../../core/validation'
import {
  SEMANTIC_THEME_TOKENS,
  validatePersonalSiteCatalog,
  type PersonalSiteCatalog,
} from './types'

function completeTokens(): Record<(typeof SEMANTIC_THEME_TOKENS)[number], string> {
  return Object.fromEntries(
    SEMANTIC_THEME_TOKENS.map((token) => [token, token]),
  ) as Record<(typeof SEMANTIC_THEME_TOKENS)[number], string>
}

function minimalCatalog(): PersonalSiteCatalog {
  return {
    packageId: 'personal-site',
    packageVersion: '1.0.0',
    presets: [
      { id: 'technical-leader', name: 'Technical leader', content: {} },
    ],
    pages: [{ key: 'home', route: '/', title: 'Home' }],
    themes: [
      {
        id: 'editorial-minimal',
        name: 'Editorial minimal',
        mode: 'light',
        tokens: completeTokens(),
        motionScale: 1,
        backgroundEffect: null,
      },
    ],
    effects: [
      {
        id: 'scroll-reveal',
        runtime: 'motion',
        compatibleComponents: [],
        conflicts: [],
        fallback: 'Content stays visible',
        performanceTier: 1,
      },
    ],
  }
}

describe('personal-site catalog descriptors', () => {
  it('accepts an exact catalog with complete semantic tokens and references', () => {
    expect(() => validatePersonalSiteCatalog(minimalCatalog())).not.toThrow()
  })

  it('rejects package descriptors with incomplete themes or effect fallback', () => {
    const missingToken = minimalCatalog()
    missingToken.themes[0]!.tokens = {
      colorCanvas: '#fff',
    } as PersonalSiteCatalog['themes'][number]['tokens']
    expect(() => validatePersonalSiteCatalog(missingToken)).toThrow(
      'theme editorial-minimal is missing semantic token colorText',
    )

    const missingFallback = minimalCatalog()
    missingFallback.effects[0]!.fallback = ''
    expect(() => validatePersonalSiteCatalog(missingFallback)).toThrow(
      'effect scroll-reveal requires a fallback',
    )
  })

  it.each([
    ['non-semantic version', (catalog: PersonalSiteCatalog) => { catalog.packageVersion = 'v1' }],
    ['duplicate ID', (catalog: PersonalSiteCatalog) => { catalog.themes.push({ ...catalog.themes[0]! }) }],
    ['unknown background effect', (catalog: PersonalSiteCatalog) => { catalog.themes[0]!.backgroundEffect = 'missing' }],
    ['unknown conflict', (catalog: PersonalSiteCatalog) => { catalog.effects[0]!.conflicts = ['missing'] }],
    ['self conflict', (catalog: PersonalSiteCatalog) => { catalog.effects[0]!.conflicts = ['scroll-reveal'] }],
  ])('rejects %s', (_label, mutate) => {
    const catalog = minimalCatalog()
    mutate(catalog)
    expect(() => validatePersonalSiteCatalog(catalog)).toThrow()
  })

  it('rejects unknown descriptor keys instead of silently accepting drift', () => {
    const catalog = minimalCatalog() as PersonalSiteCatalog & { unknown?: true }
    catalog.unknown = true
    expect(() => validatePersonalSiteCatalog(catalog)).toThrow(/unknown field/i)
  })

  it('rejects effect references outside the supplied component registry', () => {
    const catalog = minimalCatalog()
    catalog.effects[0]!.compatibleComponents = ['content.missing']

    expect(() =>
      validatePersonalSiteCatalog(catalog, new Set(['content.hero'])),
    ).toThrow(
      'effect scroll-reveal references unknown component content.missing',
    )
  })
})

function findNode(root: BuilderNode, id: string): BuilderNode {
  const pending = [root]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.id === id) return node
    for (const children of Object.values(node.children)) pending.push(...children)
  }
  throw new Error(`missing fixture node ${id}`)
}

describe('personal-site component descriptor parity fixture', () => {
  it.each(componentCases)('$name', (testCase) => {
    const document = createBuilderFixture()
    const hero = findNode(document.pages[0]!.root, 'hero-main')
    hero.props = structuredClone(testCase.props) as BuilderNode['props']
    hero.effects = structuredClone(testCase.effects) as BuilderNode['effects']

    const errors = validateBuilderDocument(document, createFixtureRegistry())
    if (testCase.valid) expect(errors).toEqual([])
    else expect(errors.map((error) => error.code)).toContain(testCase.errorCode)
  })

  it('requires schema, effect, accessibility, and performance metadata', () => {
    const descriptor = createFixtureRegistry().get('content.hero', 1)!
    expect(descriptor.propertySchemas).toEqual({
      eyebrow: { kind: 'text', required: false, maxLength: 60 },
      heading: { kind: 'text', required: true, maxLength: 120 },
    })
    expect(descriptor.allowedEffects).toEqual([
      'scroll-reveal',
      'particle-field',
      'shader-gradient',
    ])
    expect(descriptor.accessibility.label).toBe('Hero')
    expect(descriptor.performanceTier).toBe(1)
  })
})
