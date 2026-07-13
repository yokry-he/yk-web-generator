import { describe, expect, it } from 'vitest'

import {
  ComponentRegistry,
  createFixtureRegistry,
  type ComponentDescriptor,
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
  }
}

describe('ComponentRegistry', () => {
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
