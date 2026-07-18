import { describe, expect, it } from 'vitest'

import sharedAssetKindCasesJson from '../../../../../backend/internal/builder/testdata/asset-kind-cases.json?raw'

import {
  ComponentRegistry,
  componentPropertyValueMatches,
  createFixtureRegistry,
  type ComponentDescriptor,
  type ComponentPropertySchema,
} from './registry'

function descriptor(
  type: string,
  options: Partial<ComponentDescriptor> = {},
): ComponentDescriptor {
  return {
    type,
    version: 1,
    nodeKind: 'component',
    allowedParents: [],
    slots: {},
    defaultProps: {},
    ...options,
    propertySchemas: options.propertySchemas ?? {},
    allowedEffects: options.allowedEffects ?? [],
    accessibility: options.accessibility ?? {
      label: type || 'Component',
      requiresAltText: false,
      keyboardOperable: false,
    },
    performanceTier: options.performanceTier ?? 1,
  }
}

describe('ComponentRegistry', () => {
  it('owns exact trusted asset IDs and paths across clones and rejects duplicate aliases', () => {
    const registry = new ComponentRegistry()
    const source = { id: 'portrait', path: '/package/portrait.svg', kind: 'image/svg+xml' }
    registry.registerAsset(source)
    source.path = '/mutated.svg'

    expect(registry.resolveAsset('portrait')).toEqual({ id: 'portrait', path: '/package/portrait.svg', kind: 'image' })
    expect(registry.resolveAsset('/package/portrait.svg')).toEqual({ id: 'portrait', path: '/package/portrait.svg', kind: 'image' })
    expect(registry.clone().resolveAsset('portrait')).toEqual(registry.resolveAsset('portrait'))
    expect(() => registry.registerAsset({ id: 'portrait', path: '/other.svg', kind: 'image' })).toThrow(/duplicate|conflict/i)
    expect(() => registry.registerAsset({ id: 'other', path: '/package/portrait.svg', kind: 'image' })).toThrow(/duplicate|conflict/i)
  })

  it('matches the shared canonical asset kind contract without extension inference', () => {
    const fixture = JSON.parse(sharedAssetKindCasesJson) as {
      assets: Array<{ id: string; path: string; kind: string }>
      collisions: Array<{ name: string; asset: { id: string; path: string; kind: string } }>
      cases: Array<{ name: string; value: string; schemaKinds: Array<'image' | 'video' | 'svg' | 'model' | 'hdr'>; valid: boolean }>
    }
    const registry = new ComponentRegistry()
    for (const asset of fixture.assets) registry.registerAsset(asset)
    for (const testCase of fixture.cases) {
      expect(
        componentPropertyValueMatches({ kind: 'asset', kinds: testCase.schemaKinds }, testCase.value, registry),
        testCase.name,
      ).toBe(testCase.valid)
    }
    for (const collision of fixture.collisions) {
      expect(() => registry.registerAsset(collision.asset), collision.name).toThrow(/duplicate|conflict/i)
    }
  })
  it.each([
    ['component', () => Object.assign(descriptor('content.card'), { extra: true })],
    ['slot', () => descriptor('content.card', { slots: { default: { accepts: [], min: 0, extra: true } as never } })],
    ['property schema', () => descriptor('content.card', {
      defaultProps: { title: 'Hello' },
      propertySchemas: { title: { kind: 'text', required: true, maxLength: 20, extra: true } as never },
    })],
    ['accessibility', () => descriptor('content.card', {
      accessibility: { label: 'Card', requiresAltText: false, keyboardOperable: false, extra: true } as never,
    })],
  ])('rejects unknown %s descriptor fields', (_label, createInvalid) => {
    expect(() => new ComponentRegistry().register(createInvalid())).toThrow(/unknown|invalid/i)
  })

  it('rejects unknown effect descriptor fields', () => {
    expect(() => new ComponentRegistry().registerEffect({
      id: 'reveal',
      conflicts: [],
      extra: true,
    } as never)).toThrow(/unknown|invalid/i)
  })

  it.each([
    ['custom prototype', () => Object.setPrototypeOf(descriptor('content.card'), { polluted: true })],
    ['symbol key', () => {
      const candidate = descriptor('content.card')
      Object.defineProperty(candidate, Symbol('polluted'), { enumerable: true, value: true })
      return candidate
    }],
  ])('rejects a descriptor with a %s', (_label, createInvalid) => {
    expect(() => new ComponentRegistry().register(createInvalid())).toThrow(/plain|symbol|invalid/i)
  })

  it('rejects an accessor descriptor without executing its getter', () => {
    const candidate = descriptor('content.card')
    let getterCalls = 0
    Object.defineProperty(candidate, 'type', {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'content.card'
      },
    })

    expect(() => new ComponentRegistry().register(candidate)).toThrow(/data property|invalid/i)
    expect(getterCalls).toBe(0)
  })

  it('rejects an accessor effect without executing its getter', () => {
    let getterCalls = 0
    const candidate = Object.create(null) as Record<string, unknown>
    Object.defineProperties(candidate, {
      id: { enumerable: true, value: 'reveal' },
      conflicts: {
        enumerable: true,
        get() {
          getterCalls += 1
          return []
        },
      },
    })

    expect(() => new ComponentRegistry().registerEffect(candidate as never)).toThrow(/data property/i)
    expect(getterCalls).toBe(0)
  })

  it('accepts exact null-prototype component records', () => {
    const candidate = Object.assign(Object.create(null), descriptor('content.null-prototype')) as ComponentDescriptor
    expect(() => new ComponentRegistry().register(candidate)).not.toThrow()
  })

  it.each([
    [{ kind: 'text', required: true, maxLength: 20 }, 'Hello'],
    [{ kind: 'number', min: 0, max: 10 }, 5],
    [{ kind: 'boolean' }, true],
    [{ kind: 'enum', values: ['a', 'b'] }, 'a'],
    [{ kind: 'asset', kinds: ['image', 'svg'] }, 'asset_hero'],
    [{
      kind: 'object',
      fields: {
        title: { kind: 'text', required: true, maxLength: 40 },
        featured: { kind: 'boolean' },
      },
    }, { title: 'Typed object', featured: true }],
    [{
      kind: 'list',
      maxItems: 3,
      item: {
        kind: 'object',
        fields: { title: { kind: 'text', required: true, maxLength: 40 } },
      },
    }, [{ title: 'Typed list item' }]],
  ] as Array<[ComponentPropertySchema, unknown]>)('accepts the complete property schema union %#', (schema, value) => {
    const registry = new ComponentRegistry()
    expect(() => registry.register(descriptor('content.value', {
      defaultProps: { value },
      propertySchemas: { value: schema },
    }))).not.toThrow()
  })

  it.each([
    [
      'unknown object field',
      [{ title: 'Known', extra: true }],
    ],
    [
      'missing required object field',
      [{ featured: true }],
    ],
    [
      'list over its maximum',
      [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }],
    ],
  ])('rejects structured default props with %s', (_name, value) => {
    expect(() => new ComponentRegistry().register(descriptor('content.structured', {
      defaultProps: { value },
      propertySchemas: {
        value: {
          kind: 'list',
          maxItems: 2,
          item: {
            kind: 'object',
            fields: {
              title: { kind: 'text', required: true, maxLength: 40 },
              featured: { kind: 'boolean' },
            },
          },
        },
      },
    }))).toThrow(/invalid/i)
  })

  it('rejects structured schemas beyond the supported nesting depth', () => {
    let nested: ComponentPropertySchema = {
      kind: 'text',
      required: false,
      maxLength: 10,
    }
    for (let index = 0; index < 9; index += 1) {
      nested = { kind: 'list', maxItems: 1, item: nested }
    }

    expect(() => new ComponentRegistry().register(descriptor('content.deep', {
      defaultProps: { value: [] },
      propertySchemas: { value: nested },
    }))).toThrow(/depth/i)
  })

  it('returns false for an uninspectable structured runtime value', () => {
    const hostile = new Proxy([], {
      getPrototypeOf() {
        throw new Error('prototype trap')
      },
    })
    const schema: ComponentPropertySchema = {
      kind: 'list',
      maxItems: 1,
      item: { kind: 'boolean' },
    }

    expect(() => componentPropertyValueMatches(schema, hostile)).not.toThrow()
    expect(componentPropertyValueMatches(schema, hostile)).toBe(false)
  })

  it.each(['object', 'array'] as const)('returns false for a revoked %s proxy', (kind) => {
    const source = kind === 'array' ? [] : { title: 'Safe' }
    const revoked = Proxy.revocable(source, {})
    revoked.revoke()
    const schema: ComponentPropertySchema = kind === 'array'
      ? { kind: 'list', maxItems: 1, item: { kind: 'boolean' } }
      : { kind: 'object', fields: { title: { kind: 'text', required: true, maxLength: 20 } } }

    expect(() => componentPropertyValueMatches(schema, revoked.proxy)).not.toThrow()
    expect(componentPropertyValueMatches(schema, revoked.proxy)).toBe(false)
  })

  it('validates an object from one stable own-descriptor snapshot', () => {
    let titleInspections = 0
    const value = new Proxy({ title: 'Stable' }, {
      getOwnPropertyDescriptor(target, property) {
        if (property === 'title') {
          titleInspections += 1
          if (titleInspections > 1) throw new Error('second inspection')
        }
        return Reflect.getOwnPropertyDescriptor(target, property)
      },
    })
    const schema: ComponentPropertySchema = {
      kind: 'object',
      fields: { title: { kind: 'text', required: true, maxLength: 20 } },
    }

    expect(componentPropertyValueMatches(schema, value)).toBe(true)
    expect(titleInspections).toBe(1)
  })

  it.each(['constructor', '__proto__', 'prototype'])(
    'requires the structured business key %s as an own data property',
    (missingKey) => {
      const fields = JSON.parse(`{
        "constructor":{"kind":"text","required":true,"maxLength":20},
        "__proto__":{"kind":"text","required":true,"maxLength":20},
        "prototype":{"kind":"text","required":true,"maxLength":20}
      }`) as Record<string, ComponentPropertySchema>
      const value = JSON.parse(`{
        "constructor":"owned",
        "__proto__":"owned",
        "prototype":"owned"
      }`) as Record<string, unknown>
      delete value[missingKey]
      const schema: ComponentPropertySchema = { kind: 'object', fields }

      expect(componentPropertyValueMatches(schema, value)).toBe(false)
      Object.defineProperty(value, missingKey, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: 'owned',
      })
      expect(componentPropertyValueMatches(schema, value)).toBe(true)
      value[missingKey] = 42
      expect(componentPropertyValueMatches(schema, value)).toBe(false)
    },
  )

  it('enforces the exact structured object field limit', () => {
    const fields = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [
      `field${index}`,
      { kind: 'boolean' as const },
    ]))
    expect(() => new ComponentRegistry().register(descriptor('content.object-100', {
      defaultProps: { value: Object.fromEntries(Object.keys(fields).map((field) => [field, true])) },
      propertySchemas: { value: { kind: 'object', fields } },
    }))).not.toThrow()

    fields.field100 = { kind: 'boolean' }
    expect(() => new ComponentRegistry().register(descriptor('content.object-101', {
      defaultProps: { value: Object.fromEntries(Object.keys(fields).map((field) => [field, true])) },
      propertySchemas: { value: { kind: 'object', fields } },
    }))).toThrow(/fields|100|size/i)
  })

  it.each([
    ['FEFF-only required text', '\uFEFF', false],
    ['U+0085 required text', '\u0085', true],
    ['astral required text', '😀', true],
  ])('uses ECMAScript whitespace semantics for %s', (_name, value, expected) => {
    expect(componentPropertyValueMatches({ kind: 'text', required: true, maxLength: 4 }, value)).toBe(expected)
    expect(componentPropertyValueMatches({ kind: 'asset', kinds: ['image'] }, value)).toBe(expected)
  })

  it('owns property, effect, and accessibility metadata', () => {
    const registry = new ComponentRegistry()
    registry.registerEffect({ id: 'reveal', conflicts: [] })
    const source = descriptor('content.card', {
      defaultProps: { tone: 'calm' },
      propertySchemas: { tone: { kind: 'enum', values: ['calm'] } },
      allowedEffects: ['reveal'],
      accessibility: { label: 'Card', requiresAltText: false, keyboardOperable: true },
    })
    registry.register(source)
    source.propertySchemas.tone = { kind: 'enum', values: ['mutated'] }
    source.allowedEffects[0] = 'mutated'
    source.accessibility.label = 'Mutated'

    expect(registry.get('content.card', 1)).toMatchObject({
      propertySchemas: { tone: { values: ['calm'] } },
      allowedEffects: ['reveal'],
      accessibility: { label: 'Card' },
    })
  })

  it('owns nested structured property schemas', () => {
    const registry = new ComponentRegistry()
    const item: ComponentPropertySchema = {
      kind: 'object',
      fields: { title: { kind: 'text', required: true, maxLength: 40 } },
    }
    const source = descriptor('content.structured-owned', {
      defaultProps: { items: [] },
      propertySchemas: { items: { kind: 'list', maxItems: 3, item } },
    })
    registry.register(source)
    if (item.kind !== 'object') throw new Error('test schema is not an object')
    item.fields.title = { kind: 'boolean' }

    expect(registry.get('content.structured-owned', 1)?.propertySchemas.items).toMatchObject({
      kind: 'list',
      item: { kind: 'object', fields: { title: { kind: 'text' } } },
    })
  })

  it('looks up exact component versions and returns a stable list copy', () => {
    const registry = new ComponentRegistry()
    const first = descriptor('content.card')
    const second = descriptor('content.card', { version: 2 })

    registry.register(first)
    registry.register(second)

    expect(registry.get('content.card', 1)).toEqual(first)
    expect(registry.get('content.card', 2)).toEqual(second)
    expect(registry.get('content.card', 3)).toBeUndefined()

    const listed = registry.list()
    listed.pop()
    expect(registry.list()).toHaveLength(2)
  })

  it('rejects duplicate type and version pairs', () => {
    const registry = new ComponentRegistry()
    registry.register(descriptor('content.card'))

    expect(() => registry.register(descriptor('content.card'))).toThrow(
      /duplicate/i,
    )
  })

  it('rejects a null descriptor with a deterministic configuration error', () => {
    const registry = new ComponentRegistry()

    expect(() =>
      registry.register(null as unknown as ComponentDescriptor),
    ).toThrow(/invalid component descriptor/i)
  })

  it.each([
    [
      'unsupported node kind',
      descriptor('content.card', {
        nodeKind: 'widget' as unknown as ComponentDescriptor['nodeKind'],
      }),
    ],
    [
      'null default props',
      descriptor('content.card', {
        defaultProps: null as unknown as Record<string, unknown>,
      }),
    ],
  ])('rejects a descriptor with %s', (_case, invalidDescriptor) => {
    const registry = new ComponentRegistry()

    expect(() => registry.register(invalidDescriptor)).toThrow(/invalid/i)
  })

  it.each([
    ['empty type', descriptor('')],
    ['zero version', descriptor('content.card', { version: 0 })],
    ['negative version', descriptor('content.card', { version: -1 })],
    ['fractional version', descriptor('content.card', { version: 1.5 })],
    ['non-finite version', descriptor('content.card', { version: Infinity })],
    [
      'unsafe version',
      descriptor('content.card', { version: Number.MAX_SAFE_INTEGER + 1 }),
    ],
    [
      'string version',
      descriptor('content.card', { version: '1' as unknown as number }),
    ],
  ])('rejects a descriptor with %s', (_case, invalidDescriptor) => {
    const registry = new ComponentRegistry()

    expect(() => registry.register(invalidDescriptor)).toThrow(/invalid/i)
  })

  it('does not coerce a runtime string version during exact lookup', () => {
    const registry = new ComponentRegistry()
    registry.register(descriptor('content.card'))

    expect(
      registry.get('content.card', '1' as unknown as number),
    ).toBeUndefined()
  })

  it.each([
    [
      'empty slot name',
      descriptor('content.card', {
        slots: { '': { accepts: [], min: 0 } },
      }),
    ],
    [
      'negative slot minimum',
      descriptor('content.card', {
        slots: { default: { accepts: [], min: -1 } },
      }),
    ],
    [
      'unsafe slot minimum',
      descriptor('content.card', {
        slots: {
          default: { accepts: [], min: Number.MAX_SAFE_INTEGER + 1 },
        },
      }),
    ],
    [
      'fractional slot maximum',
      descriptor('content.card', {
        slots: { default: { accepts: [], min: 0, max: 1.5 } },
      }),
    ],
    [
      'maximum below minimum',
      descriptor('content.card', {
        slots: { default: { accepts: [], min: 2, max: 1 } },
      }),
    ],
    [
      'non-array parents',
      descriptor('content.card', {
        allowedParents: 'layout.root' as unknown as string[],
      }),
    ],
    [
      'non-array accepted types',
      descriptor('content.card', {
        slots: {
          default: {
            accepts: 'content.text' as unknown as string[],
            min: 0,
          },
        },
      }),
    ],
  ])('rejects invalid registry configuration: %s', (_case, invalid) => {
    const registry = new ComponentRegistry()

    expect(() => {
      registry.register(invalid)
      registry.validateConfiguration()
    }).toThrow(/invalid/i)
  })

  it.each([
    [
      'parent',
      descriptor('content.child', {
        allowedParents: ['layout.missing'],
      }),
    ],
    [
      'accepted child',
      descriptor('layout.parent', {
        slots: { default: { accepts: ['content.missing'], min: 0 } },
      }),
    ],
  ])(
    'allows forward references but rejects an unknown %s when validated',
    (_reference, invalidDescriptor) => {
      const registry = new ComponentRegistry()
      registry.register(invalidDescriptor)

      expect(() => registry.validateConfiguration()).toThrow(/unknown/i)
    },
  )

  it('allows a container in a section default slot', () => {
    const registry = createFixtureRegistry()

    expect(
      registry.canPlace('layout.container', 'layout.section', 'default'),
    ).toBe(true)
  })

  it('rejects a hero in a grid default slot', () => {
    const registry = createFixtureRegistry()

    expect(registry.canPlace('content.hero', 'layout.grid', 'default')).toBe(
      false,
    )
  })
})
