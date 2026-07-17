// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { reactive, readonly } from 'vue'

import {
  executeBuilderCommand,
  type BuilderCommand,
} from '../core/commands'
import { createBuilderFixture } from '../core/fixtures'
import {
  ComponentRegistry,
  createFixtureRegistry,
  type ComponentDescriptor,
} from '../core/registry'
import type {
  BuilderDocument,
  BuilderNode,
  BuilderNodeKind,
} from '../core/types'
import { planDrop } from './planner'
import type { BuilderDropOperation } from './types'
import BuilderDragProvider from './BuilderDragProvider.vue'

function findNode(document: BuilderDocument, id: string): BuilderNode {
  const pending = document.pages.map(({ root }) => root)
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.id === id) return node
    for (const children of Object.values(node.children)) {
      pending.push(...children)
    }
  }
  throw new Error(`missing test node ${id}`)
}

function node(
  id: string,
  componentType = 'content.hero',
  kind: BuilderNodeKind = 'component',
): BuilderNode {
  return {
    id,
    kind,
    componentType,
    componentVersion: 1,
    props:
      componentType === 'content.hero'
        ? { eyebrow: 'Personal site', heading: id }
        : {},
    styles: {},
    responsive: {},
    effects: [],
    bindings: {},
    visibility: { base: true },
    editor: { locked: false },
    children: { default: [] },
  }
}

function container(document: BuilderDocument): BuilderNode {
  return findNode(document, 'home-hero-container')
}

function renamePageTree(document: BuilderDocument, prefix: string): void {
  const page = document.pages.at(-1)!
  page.id = `${prefix}-page`
  page.key = prefix
  page.routePath = `/${prefix}`
  const pending = [page.root]
  while (pending.length > 0) {
    const current = pending.pop()!
    current.id = `${prefix}-${current.id}`
    for (const children of Object.values(current.children)) {
      pending.push(...children)
    }
  }
}

function expectMove(
  command: BuilderCommand,
  expected: Extract<BuilderCommand, { type: 'MoveNode' }>,
): void {
  expect(command).toEqual(expected)
}

function expectInvalidOperation(operation: unknown, device: 'desktop' | 'tablet' = 'desktop'): void {
  let thrown: unknown
  try {
    planDrop(
      createBuilderFixture(),
      createFixtureRegistry(),
      device,
      operation as BuilderDropOperation,
    )
  } catch (error) {
    thrown = error
  }

  expect(thrown).toBeInstanceOf(Error)
  expect((thrown as Error).message).toBe('builder_drop_invalid')
  expect((thrown as Error).message).not.toContain('SECRET')
}

function executeDrop(
  document: BuilderDocument,
  registry: ComponentRegistry,
  device: 'desktop' | 'tablet',
  operation: BuilderDropOperation,
): BuilderDocument {
  return executeBuilderCommand(
    document,
    registry,
    planDrop(document, registry, device, operation),
  ).document
}

function createCrossSlotFixture(): {
  document: BuilderDocument
  registry: ComponentRegistry
} {
  const document = createBuilderFixture()
  const parent = container(document)
  parent.children = {
    left: parent.children.default!,
    right: [node('hero-right')],
  }

  const registry = new ComponentRegistry()
  const fixtureRegistry = createFixtureRegistry()
  for (const effect of fixtureRegistry.listEffects()) registry.registerEffect(effect)
  for (const descriptor of fixtureRegistry.list()) {
    if (descriptor.type === 'layout.container') {
      descriptor.slots = {
        left: { accepts: descriptor.slots.default!.accepts, min: 0 },
        right: { accepts: descriptor.slots.default!.accepts, min: 0 },
      }
    }
    registry.register(descriptor)
  }
  registry.validateConfiguration()
  return { document, registry }
}

function createRegistryWith(
  change: (descriptor: ComponentDescriptor) => void,
): ComponentRegistry {
  const registry = new ComponentRegistry()
  const fixtureRegistry = createFixtureRegistry()
  for (const effect of fixtureRegistry.listEffects()) registry.registerEffect(effect)
  for (const descriptor of fixtureRegistry.list()) {
    change(descriptor)
    registry.register(descriptor)
  }
  registry.validateConfiguration()
  return registry
}

function createVersionedHeroRegistry(): ComponentRegistry {
  let heroV1: ComponentDescriptor | undefined
  const registry = createRegistryWith((descriptor) => {
    if (descriptor.type === 'content.hero') {
      descriptor.allowedParents = ['layout.container']
      heroV1 = structuredClone(descriptor)
    }
  })
  registry.register({
    ...structuredClone(heroV1!),
    version: 2,
    allowedParents: ['layout.container', 'layout.stack'],
  })
  registry.validateConfiguration()
  return registry
}

function createVersionedStackRegistry(): ComponentRegistry {
  let stackV1: ComponentDescriptor | undefined
  const registry = createRegistryWith((descriptor) => {
    if (descriptor.type === 'layout.stack') {
      descriptor.slots.default!.accepts =
        descriptor.slots.default!.accepts.filter(
          (componentType) => componentType !== 'content.hero',
        )
      stackV1 = structuredClone(descriptor)
    }
  })
  registry.register({
    ...structuredClone(stackV1!),
    version: 2,
    slots: {
      default: {
        ...structuredClone(stackV1!.slots.default!),
        accepts: [
          ...stackV1!.slots.default!.accepts,
          'content.hero',
        ],
      },
    },
  })
  registry.validateConfiguration()
  return registry
}

describe('planDrop', () => {
  it('rejects hostile runtime operations without invoking accessors or leaking causes', () => {
    expectInvalidOperation(null)
    expectInvalidOperation(undefined)
    expectInvalidOperation([])

    let placementReads = 0
    const accessorPlacement = {
      activeNodeId: 'hero-main',
      targetNodeId: 'home-hero-container',
      targetSlot: 'default',
    }
    Object.defineProperty(accessorPlacement, 'placement', {
      enumerable: true,
      configurable: true,
      get() {
        placementReads += 1
        throw new Error('SECRET placement getter')
      },
    })
    expectInvalidOperation(accessorPlacement)
    expect(placementReads).toBe(0)

    const traps: ProxyHandler<BuilderDropOperation>[] = [
      { getPrototypeOf: () => { throw new Error('SECRET prototype') } },
      { ownKeys: () => { throw new Error('SECRET keys') } },
      {
        getOwnPropertyDescriptor: () => {
          throw new Error('SECRET descriptor')
        },
      },
    ]
    const valid: BuilderDropOperation = {
      activeNodeId: 'hero-main',
      targetNodeId: 'target-stack',
      targetSlot: 'default',
      placement: 'inside',
    }
    for (const trap of traps) {
      expectInvalidOperation(new Proxy(valid, trap))
    }
  })

  it('validates the exact data-property operation shape without ordinary property reads', () => {
    const valid: BuilderDropOperation = {
      activeNodeId: 'hero-main',
      targetNodeId: 'target-stack',
      targetSlot: 'default',
      placement: 'inside',
    }
    let ordinaryReads = 0
    const proxied = new Proxy(valid, {
      get() {
        ordinaryReads += 1
        throw new Error('SECRET ordinary get')
      },
    })
    const document = createBuilderFixture()
    container(document).children.default!.unshift(
      node('target-stack', 'layout.stack', 'stack'),
    )
    expectMove(
      planDrop(
        document,
        createFixtureRegistry(),
        'desktop',
        proxied,
      ),
      {
        type: 'MoveNode',
        nodeId: 'hero-main',
        parentId: 'target-stack',
        slot: 'default',
        index: 0,
      },
    )
    expect(ordinaryReads).toBe(0)

    const nullPrototype = Object.assign(Object.create(null), valid)
    expect(() =>
      planDrop(
        createBuilderFixture(),
        createFixtureRegistry(),
        'tablet',
        nullPrototype,
      ),
    ).toThrow('builder_capability_forbidden')

    expectInvalidOperation({ placement: 'before' })
    expectInvalidOperation({ ...valid, extra: true })
    const symbolOperation = { ...valid } as Record<PropertyKey, unknown>
    symbolOperation[Symbol('hidden')] = true
    expectInvalidOperation(symbolOperation)
    const dangerous = { ...valid }
    Object.defineProperty(dangerous, '__proto__', {
      value: 'pollution',
      enumerable: true,
      writable: true,
      configurable: true,
    })
    expectInvalidOperation(dangerous)
    const nonEnumerable = { ...valid }
    Object.defineProperty(nonEnumerable, 'activeNodeId', {
      value: 'hero-main',
      enumerable: false,
      writable: true,
      configurable: true,
    })
    expectInvalidOperation(nonEnumerable)
  })

  it('accepts frozen, sealed, reactive, and readonly operations without mutation', () => {
    const document = createBuilderFixture()
    container(document).children.default!.unshift(
      node('target-stack', 'layout.stack', 'stack'),
    )
    const base: BuilderDropOperation = {
      activeNodeId: 'hero-main',
      targetNodeId: 'target-stack',
      targetSlot: 'default',
      placement: 'inside',
    }
    const operations = [
      Object.freeze({ ...base }),
      Object.seal({ ...base }),
      reactive({ ...base }),
      readonly({ ...base }),
    ]

    for (const operation of operations) {
      expectMove(
        planDrop(
          document,
          createFixtureRegistry(),
          'desktop',
          operation,
        ),
        {
          type: 'MoveNode',
          nodeId: 'hero-main',
          parentId: 'target-stack',
          slot: 'default',
          index: 0,
        },
      )
      expect(operation).toEqual(base)
    }
  })

  it('applies capability policy immediately after safe placement extraction', () => {
    let hostileReads = 0
    const operation = {
      placement: 'inside',
      targetNodeId: 'home-hero-container',
      targetSlot: 'default',
    }
    Object.defineProperty(operation, 'activeNodeId', {
      enumerable: true,
      configurable: true,
      get() {
        hostileReads += 1
        throw new Error('SECRET active getter')
      },
    })

    expect(() =>
      planDrop(
        createBuilderFixture(),
        createFixtureRegistry(),
        'tablet',
        operation as unknown as BuilderDropOperation,
      ),
    ).toThrow('builder_capability_forbidden')
    expect(hostileReads).toBe(0)
    expectInvalidOperation(operation)
    expect(hostileReads).toBe(0)

    const mobileOperation = {
      placement: 'before',
      targetNodeId: 'hero-main',
      targetSlot: null,
    }
    Object.defineProperty(mobileOperation, 'activeNodeId', {
      enumerable: true,
      configurable: true,
      get() {
        hostileReads += 1
        throw new Error('SECRET mobile active getter')
      },
    })
    expect(() =>
      planDrop(
        createBuilderFixture(),
        createFixtureRegistry(),
        'mobile',
        mobileOperation as unknown as BuilderDropOperation,
      ),
    ).toThrow('builder_capability_forbidden')
    expect(hostileReads).toBe(0)
  })

  it('rejects nested moves outside desktop even when called directly', () => {
    expect(() =>
      planDrop(
        createBuilderFixture(),
        createFixtureRegistry(),
        'tablet',
        {
          activeNodeId: 'hero-main',
          targetNodeId: 'home-hero-container',
          targetSlot: 'default',
          placement: 'inside',
        },
      ),
    ).toThrow('builder_capability_forbidden')
  })

  it('resolves desktop inside placement to the end of the target slot', () => {
    const document = createBuilderFixture()
    container(document).children.default!.unshift(
      node('target-stack', 'layout.stack', 'stack'),
    )

    expectMove(
      planDrop(document, createFixtureRegistry(), 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'target-stack',
        targetSlot: 'default',
        placement: 'inside',
      }),
      {
        type: 'MoveNode',
        nodeId: 'hero-main',
        parentId: 'target-stack',
        slot: 'default',
        index: 0,
      },
    )
  })

  it('computes inside append indexes after removing the active same-slot node', () => {
    const document = createBuilderFixture()
    container(document).children.default!.push(node('hero-2'))

    expectMove(
      planDrop(document, createFixtureRegistry(), 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'home-hero-container',
        targetSlot: 'default',
        placement: 'inside',
      }),
      {
        type: 'MoveNode',
        nodeId: 'hero-main',
        parentId: 'home-hero-container',
        slot: 'default',
        index: 1,
      },
    )
  })

  it('uses post-removal indexes for same-slot moves in both directions', () => {
    const document = createBuilderFixture()
    container(document).children.default!.push(node('hero-2'), node('hero-3'))
    const registry = createFixtureRegistry()

    const cases: Array<{
      activeNodeId: string
      targetNodeId: string
      placement: 'before' | 'after'
      index: number
    }> = [
      { activeNodeId: 'hero-main', targetNodeId: 'hero-2', placement: 'after', index: 1 },
      { activeNodeId: 'hero-main', targetNodeId: 'hero-3', placement: 'after', index: 2 },
      { activeNodeId: 'hero-3', targetNodeId: 'hero-2', placement: 'before', index: 1 },
      { activeNodeId: 'hero-3', targetNodeId: 'hero-main', placement: 'before', index: 0 },
    ]

    for (const testCase of cases) {
      expectMove(
        planDrop(document, registry, 'desktop', {
          activeNodeId: testCase.activeNodeId,
          targetNodeId: testCase.targetNodeId,
          targetSlot: null,
          placement: testCase.placement,
        }),
        {
          type: 'MoveNode',
          nodeId: testCase.activeNodeId,
          parentId: 'home-hero-container',
          slot: 'default',
          index: testCase.index,
        },
      )
    }
  })

  it('moves across slots without applying a same-slot index adjustment', () => {
    const document = createBuilderFixture()
    const target = node('hero-right')
    const parent = container(document)
    parent.componentType = 'layout.multi'
    parent.children = { left: parent.children.default!, right: [target] }

    const registry = new ComponentRegistry()
    registry.register({
      type: 'layout.multi',
      version: 1,
      nodeKind: 'container',
      allowedParents: [],
      slots: {
        left: { accepts: ['content.hero'], min: 0 },
        right: { accepts: ['content.hero'], min: 0 },
      },
      defaultProps: {},
      propertySchemas: {},
      allowedEffects: [],
      accessibility: { label: 'Multi column', requiresAltText: false, keyboardOperable: false },
      performanceTier: 1,
    })
    registry.register({
      type: 'content.hero',
      version: 1,
      nodeKind: 'component',
      allowedParents: ['layout.multi'],
      slots: { default: { accepts: [], min: 0, max: 0 } },
      defaultProps: {},
      propertySchemas: {},
      allowedEffects: [],
      accessibility: { label: 'Hero', requiresAltText: false, keyboardOperable: false },
      performanceTier: 1,
    })
    registry.validateConfiguration()

    expectMove(
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'hero-right',
        targetSlot: 'right',
        placement: 'after',
      }),
      {
        type: 'MoveNode',
        nodeId: 'hero-main',
        parentId: 'home-hero-container',
        slot: 'right',
        index: 1,
      },
    )
  })

  it('rejects no-op moves with a stable error', () => {
    const document = createBuilderFixture()
    container(document).children.default!.push(node('hero-2'))
    const registry = createFixtureRegistry()

    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'hero-2',
        targetSlot: null,
        placement: 'before',
      }),
    ).toThrow('builder_drop_noop')
    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-2',
        targetNodeId: 'home-hero-container',
        targetSlot: 'default',
        placement: 'inside',
      }),
    ).toThrow('builder_drop_noop')
  })

  it('rejects reordering and nesting according to device policy before structure checks', () => {
    const invalidOperation: BuilderDropOperation = {
      activeNodeId: 'missing-active',
      targetNodeId: 'missing-target',
      targetSlot: null,
      placement: 'before',
    }
    expect(() =>
      planDrop(
        createBuilderFixture(),
        createFixtureRegistry(),
        'mobile',
        invalidOperation,
      ),
    ).toThrow('builder_capability_forbidden')
    expect(() =>
      planDrop(
        createBuilderFixture(),
        createFixtureRegistry(),
        'mobile',
        { ...invalidOperation, placement: 'inside' },
      ),
    ).toThrow('builder_capability_forbidden')
    expect(() =>
      planDrop(
        createBuilderFixture(),
        createFixtureRegistry(),
        'wide' as never,
        invalidOperation,
      ),
    ).toThrow('builder_capability_forbidden')
  })

  it('treats only same-parent same-slot before/after moves as reorder', () => {
    const crossParent = createBuilderFixture()
    const stack = node('target-stack', 'layout.stack', 'stack')
    stack.children.default!.push(node('hero-2'))
    container(crossParent).children.default!.unshift(stack)
    const crossParentOperation: BuilderDropOperation = {
      activeNodeId: 'hero-main',
      targetNodeId: 'hero-2',
      targetSlot: null,
      placement: 'before',
    }

    expect(() =>
      planDrop(
        crossParent,
        createFixtureRegistry(),
        'tablet',
        crossParentOperation,
      ),
    ).toThrow('builder_capability_forbidden')
    expect(() =>
      planDrop(
        crossParent,
        new ComponentRegistry(),
        'tablet',
        crossParentOperation,
      ),
    ).toThrow('builder_capability_forbidden')

    const crossSlot = createCrossSlotFixture()
    expect(() =>
      planDrop(crossSlot.document, crossSlot.registry, 'tablet', {
        activeNodeId: 'hero-main',
        targetNodeId: 'hero-right',
        targetSlot: 'right',
        placement: 'after',
      }),
    ).toThrow('builder_capability_forbidden')

    expect(() =>
      planDrop(
        createBuilderFixture(),
        createFixtureRegistry(),
        'tablet',
        {
          activeNodeId: 'hero-main',
          targetNodeId: 'missing-target',
          targetSlot: null,
          placement: 'before',
        },
      ),
    ).toThrow('builder_drop_invalid')
  })

  it('rejects roots, missing targets, cycles, and cross-page moves', () => {
    const document = createBuilderFixture()
    const secondPage = structuredClone(document.pages[0]!)
    document.pages.push(secondPage)
    renamePageTree(document, 'second')
    const registry = createFixtureRegistry()

    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'home-page-root',
        targetNodeId: 'home-hero-section',
        targetSlot: null,
        placement: 'before',
      }),
    ).toThrow('builder_drop_invalid')
    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'home-page-root',
        targetSlot: null,
        placement: 'after',
      }),
    ).toThrow('builder_drop_invalid')
    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'missing-target',
        targetSlot: null,
        placement: 'before',
      }),
    ).toThrow('builder_drop_invalid')
    for (const placement of ['inside', 'before', 'after'] as const) {
      expect(() =>
        planDrop(document, registry, 'desktop', {
          activeNodeId: 'home-hero-container',
          targetNodeId: 'hero-main',
          targetSlot: placement === 'inside' ? 'default' : null,
          placement,
        }),
      ).toThrow('builder_drop_cycle')
    }
    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'second-home-hero-container',
        targetSlot: 'default',
        placement: 'inside',
      }),
    ).toThrow('builder_drop_cross_page')
  })

  it('rejects invalid slots and registry-incompatible placement', () => {
    const document = createBuilderFixture()
    const registry = createFixtureRegistry()

    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'home-hero-container',
        targetSlot: 'unknown',
        placement: 'inside',
      }),
    ).toThrow('builder_drop_invalid')
    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'hero-main',
        targetSlot: 'wrong',
        placement: 'before',
      }),
    ).toThrow('builder_drop_cycle')
    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'home-hero-section',
        targetSlot: 'wrong',
        placement: 'before',
      }),
    ).toThrow('builder_drop_invalid')
    expect(() =>
      planDrop(document, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'home-page-root',
        targetSlot: 'default',
        placement: 'inside',
      }),
    ).toThrow('builder_drop_registry_rejected')
  })

  it('uses exact active component versions for registry placement', () => {
    const registry = createVersionedHeroRegistry()
    const rejected = createBuilderFixture()
    container(rejected).children.default!.unshift(
      node('target-stack', 'layout.stack', 'stack'),
    )
    expect(registry.canPlace('content.hero', 'layout.stack', 'default')).toBe(true)
    expect(() =>
      planDrop(rejected, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'target-stack',
        targetSlot: 'default',
        placement: 'inside',
      }),
    ).toThrow('builder_drop_registry_rejected')

    const allowed = createBuilderFixture()
    findNode(allowed, 'hero-main').componentVersion = 2
    container(allowed).children.default!.unshift(
      node('target-stack', 'layout.stack', 'stack'),
    )
    const result = executeDrop(allowed, registry, 'desktop', {
      activeNodeId: 'hero-main',
      targetNodeId: 'target-stack',
      targetSlot: 'default',
      placement: 'inside',
    })
    expect(findNode(result, 'target-stack').children.default![0]!.id).toBe(
      'hero-main',
    )
  })

  it('uses exact parent component versions for registry placement', () => {
    const registry = createVersionedStackRegistry()
    const rejected = createBuilderFixture()
    const rejectedStack = node('target-stack', 'layout.stack', 'stack')
    container(rejected).children.default!.unshift(rejectedStack)
    expect(registry.canPlace('content.hero', 'layout.stack', 'default')).toBe(true)
    expect(() =>
      planDrop(rejected, registry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'target-stack',
        targetSlot: 'default',
        placement: 'inside',
      }),
    ).toThrow('builder_drop_registry_rejected')

    const allowed = createBuilderFixture()
    const allowedStack = node('target-stack', 'layout.stack', 'stack')
    allowedStack.componentVersion = 2
    container(allowed).children.default!.unshift(allowedStack)
    const result = executeDrop(allowed, registry, 'desktop', {
      activeNodeId: 'hero-main',
      targetNodeId: 'target-stack',
      targetSlot: 'default',
      placement: 'inside',
    })
    expect(findNode(result, 'target-stack').children.default![0]!.id).toBe(
      'hero-main',
    )
  })

  it('enforces source minimum and destination maximum for structural moves', () => {
    const sourceMinimum = createBuilderFixture()
    const targetContainer = node(
      'target-container',
      'layout.container',
      'container',
    )
    targetContainer.children.default!.push(
      node('target-stack', 'layout.stack', 'stack'),
    )
    findNode(sourceMinimum, 'home-hero-section').children.default!.push(
      targetContainer,
    )
    const minimumRegistry = createRegistryWith((descriptor) => {
      if (descriptor.type === 'layout.container') {
        descriptor.slots.default!.min = 1
      }
    })
    expect(() =>
      planDrop(sourceMinimum, minimumRegistry, 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'target-stack',
        targetSlot: 'default',
        placement: 'inside',
      }),
    ).toThrow('builder_drop_registry_rejected')

    for (const placement of ['inside', 'before', 'after'] as const) {
      const targetMaximum = createBuilderFixture()
      const fullStack = node('target-stack', 'layout.stack', 'stack')
      fullStack.children.default!.push(node('hero-2'))
      container(targetMaximum).children.default!.unshift(fullStack)
      const maximumRegistry = createRegistryWith((descriptor) => {
        if (descriptor.type === 'layout.stack') {
          descriptor.slots.default!.max = 1
        }
      })
      expect(() =>
        planDrop(targetMaximum, maximumRegistry, 'desktop', {
          activeNodeId: 'hero-main',
          targetNodeId:
            placement === 'inside' ? 'target-stack' : 'hero-2',
          targetSlot: placement === 'inside' ? 'default' : null,
          placement,
        }),
      ).toThrow('builder_drop_registry_rejected')
    }
  })

  it('does not apply min/max deltas to same-slot moves', () => {
    const document = createBuilderFixture()
    container(document).children.default!.push(node('hero-2'))
    const registry = createRegistryWith((descriptor) => {
      if (descriptor.type === 'layout.container') {
        descriptor.slots.default!.min = 2
        descriptor.slots.default!.max = 2
      }
    })

    const appended = executeDrop(document, registry, 'desktop', {
      activeNodeId: 'hero-main',
      targetNodeId: 'home-hero-container',
      targetSlot: 'default',
      placement: 'inside',
    })
    expect(container(appended).children.default!.map(({ id }) => id)).toEqual([
      'hero-2',
      'hero-main',
    ])
  })

  it('rejects duplicate node IDs instead of selecting an ambiguous location', () => {
    const document = createBuilderFixture()
    container(document).children.default!.push(node('hero-main'))

    expect(() =>
      planDrop(document, createFixtureRegistry(), 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'home-hero-container',
        targetSlot: 'default',
        placement: 'inside',
      }),
    ).toThrow('builder_drop_invalid')
  })

  it('indexes very deep trees iteratively without overflowing the call stack', () => {
    const document = createBuilderFixture()
    let chain = node('deep-11999', 'layout.grid', 'grid')
    for (let depth = 11_998; depth >= 0; depth -= 1) {
      const componentType = depth % 2 === 0 ? 'layout.stack' : 'layout.grid'
      const parent = node(
        `deep-${depth}`,
        componentType,
        componentType === 'layout.stack' ? 'stack' : 'grid',
      )
      parent.children.default!.push(chain)
      chain = parent
    }
    container(document).children.default!.unshift(chain)

    expectMove(
      planDrop(document, createFixtureRegistry(), 'desktop', {
        activeNodeId: 'hero-main',
        targetNodeId: 'deep-0',
        targetSlot: null,
        placement: 'before',
      }),
      {
        type: 'MoveNode',
        nodeId: 'hero-main',
        parentId: 'home-hero-container',
        slot: 'default',
        index: 0,
      },
    )
  })

  it('does not mutate the document, registry, or operation', () => {
    const document = createBuilderFixture()
    container(document).children.default!.unshift(
      node('target-stack', 'layout.stack', 'stack'),
    )
    const registry = createFixtureRegistry()
    const operation: BuilderDropOperation = {
      activeNodeId: 'hero-main',
      targetNodeId: 'target-stack',
      targetSlot: 'default',
      placement: 'inside',
    }
    const documentSnapshot = structuredClone(document)
    const registrySnapshot = registry.list()
    const operationSnapshot = structuredClone(operation)

    planDrop(document, registry, 'desktop', operation)

    expect(document).toEqual(documentSnapshot)
    expect(registry.list()).toEqual(registrySnapshot)
    expect(operation).toEqual(operationSnapshot)
  })

  it('executes planned same-slot moves in both directions', () => {
    const registry = createFixtureRegistry()

    const movingLater = createBuilderFixture()
    container(movingLater).children.default!.push(node('hero-2'), node('hero-3'))
    const movedLater = executeDrop(movingLater, registry, 'desktop', {
      activeNodeId: 'hero-main',
      targetNodeId: 'hero-2',
      targetSlot: null,
      placement: 'after',
    })
    expect(container(movedLater).children.default!.map(({ id }) => id)).toEqual([
      'hero-2',
      'hero-main',
      'hero-3',
    ])

    const movingEarlier = createBuilderFixture()
    container(movingEarlier).children.default!.push(node('hero-2'), node('hero-3'))
    const movedEarlier = executeDrop(movingEarlier, registry, 'desktop', {
      activeNodeId: 'hero-3',
      targetNodeId: 'hero-2',
      targetSlot: null,
      placement: 'before',
    })
    expect(container(movedEarlier).children.default!.map(({ id }) => id)).toEqual([
      'hero-main',
      'hero-3',
      'hero-2',
    ])
  })

  it('executes planned cross-slot and inside append moves', () => {
    const crossSlot = createCrossSlotFixture()
    const movedAcross = executeDrop(
      crossSlot.document,
      crossSlot.registry,
      'desktop',
      {
        activeNodeId: 'hero-main',
        targetNodeId: 'hero-right',
        targetSlot: 'right',
        placement: 'after',
      },
    )
    expect(container(movedAcross).children.left).toEqual([])
    expect(container(movedAcross).children.right!.map(({ id }) => id)).toEqual([
      'hero-right',
      'hero-main',
    ])

    const append = createBuilderFixture()
    container(append).children.default!.push(node('hero-2'))
    const appended = executeDrop(append, createFixtureRegistry(), 'desktop', {
      activeNodeId: 'hero-main',
      targetNodeId: 'home-hero-container',
      targetSlot: 'default',
      placement: 'inside',
    })
    expect(container(appended).children.default!.map(({ id }) => id)).toEqual([
      'hero-2',
      'hero-main',
    ])
  })

  it('executes desktop nested moves and tablet reorder moves end to end', () => {
    const desktop = createBuilderFixture()
    container(desktop).children.default!.unshift(
      node('target-stack', 'layout.stack', 'stack'),
    )
    const nested = executeDrop(desktop, createFixtureRegistry(), 'desktop', {
      activeNodeId: 'hero-main',
      targetNodeId: 'target-stack',
      targetSlot: 'default',
      placement: 'inside',
    })
    expect(container(nested).children.default!.map(({ id }) => id)).toEqual([
      'target-stack',
    ])
    expect(findNode(nested, 'target-stack').children.default!.map(({ id }) => id)).toEqual([
      'hero-main',
    ])

    const tablet = createBuilderFixture()
    container(tablet).children.default!.push(node('hero-2'))
    const reordered = executeDrop(tablet, createFixtureRegistry(), 'tablet', {
      activeNodeId: 'hero-2',
      targetNodeId: 'hero-main',
      targetSlot: null,
      placement: 'before',
    })
    expect(container(reordered).children.default!.map(({ id }) => id)).toEqual([
      'hero-2',
      'hero-main',
    ])
  })
})

describe('BuilderDragProvider', () => {
  function mountProvider() {
    return mount(BuilderDragProvider, {
      global: {
        stubs: {
          BuilderDndBoundary: {
            name: 'BuilderDndBoundary',
            emits: ['dragEnd'],
            template: '<section><slot /></section>',
          },
        },
      },
    })
  }

  it('emits only the stable builder operation from valid drag data', () => {
    const wrapper = mountProvider()
    wrapper.getComponent({ name: 'BuilderDndBoundary' }).vm.$emit('dragEnd', {
      canceled: false,
      operation: {
        source: { data: { builderDrag: { nodeId: 'hero-main' } } },
        target: {
          data: {
            builderDrop: {
              nodeId: 'home-hero-container',
              slot: 'default',
              placement: 'inside',
            },
          },
        },
      },
    })

    expect(wrapper.emitted('drop')).toEqual([
      [
        {
          activeNodeId: 'hero-main',
          targetNodeId: 'home-hero-container',
          targetSlot: 'default',
          placement: 'inside',
        },
      ],
    ])
  })

  it('does not emit canceled or malformed third-party events', () => {
    const wrapper = mountProvider()
    const provider = wrapper.getComponent({ name: 'BuilderDndBoundary' })
    provider.vm.$emit('dragEnd', {
      canceled: true,
      operation: {
        source: { data: { builderDrag: { nodeId: 'hero-main' } } },
        target: {
          data: {
            builderDrop: {
              nodeId: 'home-hero-container',
              slot: 'default',
              placement: 'inside',
            },
          },
        },
      },
    })
    provider.vm.$emit('dragEnd', {
      canceled: false,
      operation: {
        source: { data: { builderDrag: { nodeId: '' } } },
        target: {
          data: {
            builderDrop: {
              nodeId: 'home-hero-container',
              slot: null,
              placement: 'inside',
            },
          },
        },
      },
    })
    provider.vm.$emit('dragEnd', {
      canceled: false,
      operation: { source: null, target: null },
    })

    expect(wrapper.emitted('drop')).toBeUndefined()
  })
})
