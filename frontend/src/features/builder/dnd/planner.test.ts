// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import type { BuilderCommand } from '../core/commands'
import { createBuilderFixture } from '../core/fixtures'
import {
  ComponentRegistry,
  createFixtureRegistry,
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
    props: {},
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

describe('planDrop', () => {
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
          ...testCase,
          targetSlot: null,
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
    })
    registry.register({
      type: 'content.hero',
      version: 1,
      nodeKind: 'component',
      allowedParents: ['layout.multi'],
      slots: { default: { accepts: [], min: 0, max: 0 } },
      defaultProps: {},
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
