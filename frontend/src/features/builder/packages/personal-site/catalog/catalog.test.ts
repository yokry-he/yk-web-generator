import { describe, expect, it } from 'vitest'

import sharedCasesJson from '../../../../../../../backend/internal/builder/testdata/personal-site-component-cases.json?raw'
import {
  ComponentRegistry,
  type ComponentDescriptor,
} from '../../../core/registry'
import { createBuilderFixture } from '../../../core/fixtures'
import type { BuilderNode } from '../../../core/types'
import { validateBuilderDocument } from '../../../core/validation'
import { personalSiteComponentRegistry } from '../components/registry'
import {
  SEMANTIC_THEME_TOKENS,
  validatePersonalSiteCatalog,
  type PersonalSiteCatalog,
  type PersonalSiteCatalogValidationContext,
} from './types'

interface SharedCases {
  componentCases: Array<{
    name: string
    valid: boolean
    errorCode?: string
    props: BuilderNode['props']
    effects: BuilderNode['effects']
  }>
  descriptorCases: Array<{
    name: string
    valid: boolean
    descriptor: Record<string, unknown> & {
      type?: string
      slots?: Record<string, unknown>
    }
  }>
}

const sharedCases = JSON.parse(sharedCasesJson) as SharedCases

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

function validationContext(
  allowedEffects: readonly string[] = [],
): PersonalSiteCatalogValidationContext {
  return {
    knownComponentIds: new Set(['content.hero']),
    allowedEffectsByComponent: new Map([['content.hero', allowedEffects]]),
  }
}

describe('personal-site catalog descriptors', () => {
  it('accepts an exact catalog with complete semantic tokens and references', () => {
    expect(() => validatePersonalSiteCatalog(minimalCatalog(), validationContext())).not.toThrow()
  })

  it('rejects package descriptors with incomplete themes or effect fallback', () => {
    const missingToken = minimalCatalog()
    missingToken.themes[0]!.tokens = {
      colorCanvas: '#fff',
    } as PersonalSiteCatalog['themes'][number]['tokens']
    expect(() => validatePersonalSiteCatalog(missingToken, validationContext())).toThrow(
      'theme editorial-minimal is missing semantic token colorText',
    )

    const missingFallback = minimalCatalog()
    missingFallback.effects[0]!.fallback = ''
    expect(() => validatePersonalSiteCatalog(missingFallback, validationContext())).toThrow(
      'effect scroll-reveal requires a fallback',
    )
  })

  it('fails closed on missing, extra, accessor, or symbol theme tokens', () => {
    const missing = minimalCatalog()
    delete (missing.themes[0]!.tokens as Partial<typeof missing.themes[0]['tokens']>).motionDuration
    expect(() => validatePersonalSiteCatalog(missing, validationContext())).toThrow(/motionDuration/)

    const extra = minimalCatalog()
    ;(extra.themes[0]!.tokens as Record<string, string>).unknownToken = '1px'
    expect(() => validatePersonalSiteCatalog(extra, validationContext())).toThrow(/unknown field unknownToken/i)

    let accessed = false
    const accessor = minimalCatalog()
    Object.defineProperty(accessor.themes[0]!.tokens, 'motionDuration', {
      enumerable: true,
      get: () => {
        accessed = true
        return '200ms'
      },
    })
    expect(() => validatePersonalSiteCatalog(accessor, validationContext())).toThrow(/data property/i)
    expect(accessed).toBe(false)

    const symbol = minimalCatalog()
    Object.defineProperty(symbol.themes[0]!.tokens, Symbol('token'), {
      enumerable: true,
      value: 'unsafe',
    })
    expect(() => validatePersonalSiteCatalog(symbol, validationContext())).toThrow(/unknown field Symbol\(token\)/i)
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
    expect(() => validatePersonalSiteCatalog(catalog, validationContext())).toThrow()
  })

  it('rejects unknown descriptor keys instead of silently accepting drift', () => {
    const catalog = minimalCatalog() as PersonalSiteCatalog & { unknown?: true }
    catalog.unknown = true
    expect(() => validatePersonalSiteCatalog(catalog, validationContext())).toThrow(/unknown field/i)
  })

  it('fails closed when component registry IDs are unavailable', () => {
    expect(() => validatePersonalSiteCatalog(minimalCatalog(), undefined as never)).toThrow(/validation context/i)
  })

  it('rejects effect references outside the supplied component registry', () => {
    const catalog = minimalCatalog()
    catalog.effects[0]!.compatibleComponents = ['content.missing']

    expect(() =>
      validatePersonalSiteCatalog(catalog, validationContext()),
    ).toThrow(
      'effect scroll-reveal references unknown component content.missing',
    )
  })

  it('enforces compatible effects in both catalog and component contracts', () => {
    const catalog = minimalCatalog()
    catalog.effects[0]!.compatibleComponents = ['content.hero']
    expect(() => validatePersonalSiteCatalog(catalog, validationContext(['scroll-reveal']))).not.toThrow()

    expect(() => validatePersonalSiteCatalog(
      catalog,
      {
        knownComponentIds: new Set(['content.hero']),
        allowedEffectsByComponent: new Map(),
      },
    )).toThrow(/missing effect contract for component content.hero/i)

    expect(() => validatePersonalSiteCatalog(
      catalog,
      validationContext(),
    )).toThrow(/does not allow effect scroll-reveal/i)

    catalog.effects[0]!.compatibleComponents = []
    expect(() => validatePersonalSiteCatalog(catalog, validationContext(['scroll-reveal']))).toThrow(
      /effect scroll-reveal does not declare compatible component content.hero/i,
    )
  })

  it.each([
    ['extra component', new Map([['content.hero', []], ['content.unknown', []]])],
    ['duplicate effect', new Map([['content.hero', ['scroll-reveal', 'scroll-reveal']]])],
    ['unknown effect', new Map([['content.hero', ['missing-effect']]])],
    ['blank effect', new Map([['content.hero', ['']]])],
    ['sparse effect list', new Map([['content.hero', new Array(1) as string[]]])],
    ['invalid effect list', new Map([['content.hero', 'scroll-reveal' as never]])],
  ])('rejects an incomplete or invalid component effect contract: %s', (_label, contract) => {
    expect(() => validatePersonalSiteCatalog(minimalCatalog(), {
      knownComponentIds: new Set(['content.hero']),
      allowedEffectsByComponent: contract,
    })).toThrow()
  })

  it.each([
    ['Set.has', 'knownComponentIds', 'has'],
    ['Map.get', 'allowedEffectsByComponent', 'get'],
    ['Set Symbol.iterator', 'knownComponentIds', Symbol.iterator],
  ] as const)('rejects accessor shadowing on %s without executing it', (
    _label,
    targetName,
    key,
  ) => {
    const context = validationContext()
    let getterCalls = 0
    Object.defineProperty(context[targetName], key, {
      configurable: true,
      get() {
        getterCalls += 1
        return () => []
      },
    })

    expect(() => validatePersonalSiteCatalog(minimalCatalog(), context)).toThrow(/validation context|own propert/i)
    expect(getterCalls).toBe(0)
  })

  it('rejects arbitrary own symbols on collection inputs', () => {
    const context = validationContext()
    Object.defineProperty(context.allowedEffectsByComponent, Symbol('shadow'), {
      value: true,
    })

    expect(() => validatePersonalSiteCatalog(minimalCatalog(), context)).toThrow(/own propert|symbol/i)
  })

  it.each([
    ['Set', {
      knownComponentIds: new Proxy(new Set(['content.hero']), {
        ownKeys() { throw new Error('set trap') },
      }),
      allowedEffectsByComponent: new Map([['content.hero', []]]),
    }],
    ['Map', {
      knownComponentIds: new Set(['content.hero']),
      allowedEffectsByComponent: new Proxy(new Map([['content.hero', []]]), {
        ownKeys() { throw new Error('map trap') },
      }),
    }],
  ])('fails closed for throwing %s proxies', (_label, context) => {
    expect(() => validatePersonalSiteCatalog(
      minimalCatalog(),
      context as PersonalSiteCatalogValidationContext,
    )).toThrow(/validation context/i)
  })

  it('cannot bypass an unknown compatible component with shadowed collection methods', () => {
    const catalog = minimalCatalog()
    catalog.effects[0]!.compatibleComponents = ['content.missing']
    const context = validationContext(['scroll-reveal'])
    Object.defineProperties(context.knownComponentIds, {
      has: { value: () => true },
    })
    Object.defineProperties(context.allowedEffectsByComponent, {
      has: { value: () => true },
      get: { value: () => ['scroll-reveal'] },
    })

    expect(() => validatePersonalSiteCatalog(catalog, context)).toThrow(/own propert|unknown component/i)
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
  it.each(sharedCases.componentCases)('$name', (testCase) => {
    const document = createBuilderFixture()
    const hero = findNode(document.pages[0]!.root, 'hero-main')
    hero.props = structuredClone(testCase.props) as BuilderNode['props']
    hero.effects = structuredClone(testCase.effects) as BuilderNode['effects']

    const errors = validateBuilderDocument(document, personalSiteComponentRegistry())
    if (testCase.valid) expect(errors).toEqual([])
    else expect(errors.map((error) => error.code)).toContain(testCase.errorCode)
  })

  it.each(sharedCases.descriptorCases)('descriptor parity: $name', (testCase) => {
    const registry = new ComponentRegistry()
    registry.registerEffect({ id: 'scroll-reveal', conflicts: [] })
    const sourceSlotsPrototype = Object.getPrototypeOf(testCase.descriptor.slots!)
    const register = () => {
      registry.register(testCase.descriptor as unknown as ComponentDescriptor)
      registry.validateConfiguration()
    }

    if (testCase.valid) {
      expect(register).not.toThrow()
      if (testCase.name === 'dynamic business keys named like prototype fields') {
        const stored = registry.get('content.dynamic-business-keys', 1)!
        expect(Object.getPrototypeOf(testCase.descriptor.slots!)).toBe(sourceSlotsPrototype)
        expect(Object.getPrototypeOf(stored.slots)).toBeNull()
        expect(Object.getPrototypeOf(stored.defaultProps)).toBeNull()
        expect(Object.getPrototypeOf(stored.propertySchemas)).toBeNull()
        for (const key of ['__proto__', 'constructor', 'prototype']) {
          expect(Object.hasOwn(stored.slots, key)).toBe(true)
          expect(Object.hasOwn(stored.defaultProps, key)).toBe(true)
          expect(Object.hasOwn(stored.propertySchemas, key)).toBe(true)
        }
        expect(Object.getPrototypeOf(Object.prototype)).toBeNull()
      }
    } else expect(register).toThrow()
  })

  it('requires schema, effect, accessibility, and performance metadata', () => {
    const descriptor = personalSiteComponentRegistry().get('content.hero', 1)!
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
