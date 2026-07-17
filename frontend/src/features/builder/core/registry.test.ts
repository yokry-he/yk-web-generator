import { describe, expect, it } from 'vitest'

import {
  ComponentRegistry,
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
  it.each([
    [{ kind: 'text', required: true, maxLength: 20 }, 'Hello'],
    [{ kind: 'number', min: 0, max: 10 }, 5],
    [{ kind: 'boolean' }, true],
    [{ kind: 'enum', values: ['a', 'b'] }, 'a'],
    [{ kind: 'asset', kinds: ['image', 'svg'] }, 'asset_hero'],
  ] as Array<[ComponentPropertySchema, unknown]>)('accepts the complete property schema union %#', (schema, value) => {
    const registry = new ComponentRegistry()
    expect(() => registry.register(descriptor('content.value', {
      defaultProps: { value },
      propertySchemas: { value: schema },
    }))).not.toThrow()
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
