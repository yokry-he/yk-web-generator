import { describe, expect, it } from 'vitest'

import { createBuilderFixture } from './fixtures'
import { createFixtureRegistry } from './registry'
import type { BuilderDocument, BuilderNode } from './types'
import { executeBuilderCommand, findBuilderNode } from './commands'

const registry = createFixtureRegistry()

function node(
  id: string,
  componentType = 'content.hero',
  kind: BuilderNode['kind'] = 'component',
): BuilderNode {
  return {
    id,
    kind,
    componentType,
    componentVersion: 1,
    props: { nested: { value: id } },
    styles: {},
    responsive: {},
    effects: [],
    bindings: {},
    visibility: { base: true },
    editor: { locked: false },
    children: { default: [] },
  }
}

function executeRoundTrip(
  before: BuilderDocument,
  command: Parameters<typeof executeBuilderCommand>[1],
) {
  const snapshot = structuredClone(before)
  const result = executeBuilderCommand(before, command, registry)
  expect(before).toEqual(snapshot)
  expect(
    executeBuilderCommand(result.document, result.inverse, registry).document,
  ).toEqual(before)
  return result.document
}

function container(document: BuilderDocument) {
  return findBuilderNode(document, 'home-hero-container')!
}

describe('executeBuilderCommand', () => {
  it('updates props with shallow merge and undefined deletion without mutating input', () => {
    const before = createBuilderFixture()
    const originalRoot = before.pages[0]!.root
    const hero = findBuilderNode(before, 'hero-main')!
    hero.props.removed = 'old'

    const after = executeRoundTrip(before, {
      type: 'UpdateProps',
      nodeId: 'hero-main',
      patch: { alignment: 'center', removed: undefined },
    })

    expect(findBuilderNode(after, 'hero-main')!.props).toMatchObject({
      alignment: 'center',
    })
    expect(findBuilderNode(after, 'hero-main')!.props).not.toHaveProperty('removed')
    expect(after.pages[0]!.root).not.toBe(originalRoot)
    expect(after.globalSettings).toBe(before.globalSettings)
  })

  it('owns mutable prop and responsive command payloads', () => {
    const propValue = { color: 'mint' }
    const responsiveValue = { columns: 3 }
    const withProps = executeBuilderCommand(createBuilderFixture(), {
      type: 'UpdateProps',
      nodeId: 'hero-main',
      patch: { appearance: propValue },
    }, registry).document
    const withResponsive = executeBuilderCommand(withProps, {
      type: 'UpdateResponsiveValue',
      nodeId: 'hero-main',
      property: 'layout',
      breakpoint: 'desktop',
      value: responsiveValue,
    }, registry).document

    propValue.color = 'externally-mutated'
    responsiveValue.columns = 9
    expect(findBuilderNode(withResponsive, 'hero-main')!.props.appearance).toEqual({ color: 'mint' })
    expect(findBuilderNode(withResponsive, 'hero-main')!.responsive.layout!.desktop).toEqual({ columns: 3 })
  })

  it('inserts a node at an explicit slot index and shares unaffected state', () => {
    const before = createBuilderFixture()
    const inserted = node('hero-secondary')
    const after = executeRoundTrip(before, {
      type: 'InsertNode',
      parentId: 'home-hero-container',
      slot: 'default',
      index: 0,
      node: inserted,
    })

    expect(container(after).children.default!.map(({ id }) => id)).toEqual([
      'hero-secondary',
      'hero-main',
    ])
    expect(container(after).children.default![0]).not.toBe(inserted)
    expect(after.dataSources).toBe(before.dataSources)
  })

  it('removes a non-root node and restores it with its inverse', () => {
    const before = createBuilderFixture()
    const after = executeRoundTrip(before, {
      type: 'RemoveNode',
      nodeId: 'hero-main',
    })
    expect(findBuilderNode(after, 'hero-main')).toBeUndefined()
  })

  it('duplicates a complete subtree with explicit IDs and no mutable sharing', () => {
    const before = createBuilderFixture()
    const after = executeRoundTrip(before, {
      type: 'DuplicateNode',
      nodeId: 'home-hero-container',
      newIds: {
        'home-hero-container': 'second-container',
        'hero-main': 'second-hero',
      },
    })
    const original = findBuilderNode(after, 'home-hero-container')!
    const duplicate = findBuilderNode(after, 'second-container')!
    expect(duplicate.children.default![0]!.id).toBe('second-hero')
    expect(duplicate.props).not.toBe(original.props)
    expect(duplicate.children).not.toBe(original.children)
    expect(duplicate.children.default![0]!.props).not.toBe(
      original.children.default![0]!.props,
    )
  })

  it('wraps contiguous siblings in an accepting wrapper', () => {
    const before = createBuilderFixture()
    container(before).children.default!.push(node('hero-secondary'))
    const wrapper = node('hero-stack', 'layout.stack', 'stack')
    const after = executeRoundTrip(before, {
      type: 'WrapNodes',
      nodeIds: ['hero-main', 'hero-secondary'],
      parentId: 'home-hero-container',
      slot: 'default',
      index: 0,
      wrapper,
    })
    expect(container(after).children.default!.map(({ id }) => id)).toEqual([
      'hero-stack',
    ])
    expect(findBuilderNode(after, 'hero-stack')!.children.default!.map(({ id }) => id)).toEqual([
      'hero-main',
      'hero-secondary',
    ])
  })

  it('moves within one slot using the post-removal target index', () => {
    const forward = createBuilderFixture()
    container(forward).children.default!.push(node('hero-2'), node('hero-3'))
    const movedForward = executeRoundTrip(forward, {
      type: 'MoveNode',
      nodeId: 'hero-main',
      parentId: 'home-hero-container',
      slot: 'default',
      index: 2,
    })
    expect(container(movedForward).children.default!.map(({ id }) => id)).toEqual([
      'hero-2',
      'hero-3',
      'hero-main',
    ])

    const backward = structuredClone(forward)
    const movedBackward = executeRoundTrip(backward, {
      type: 'MoveNode',
      nodeId: 'hero-3',
      parentId: 'home-hero-container',
      slot: 'default',
      index: 0,
    })
    expect(container(movedBackward).children.default!.map(({ id }) => id)).toEqual([
      'hero-3',
      'hero-main',
      'hero-2',
    ])
  })

  it('moves across parents and slots', () => {
    const before = createBuilderFixture()
    const stack = node('target-stack', 'layout.stack', 'stack')
    container(before).children.default!.unshift(stack)
    const after = executeRoundTrip(before, {
      type: 'MoveNode',
      nodeId: 'hero-main',
      parentId: 'target-stack',
      slot: 'default',
      index: 0,
    })
    expect(container(after).children.default!.map(({ id }) => id)).toEqual([
      'target-stack',
    ])
    expect(findBuilderNode(after, 'target-stack')!.children.default![0]!.id).toBe('hero-main')
  })

  it('updates one responsive breakpoint while preserving the others', () => {
    const before = createBuilderFixture()
    findBuilderNode(before, 'hero-main')!.responsive.width = {
      base: '100%',
      tablet: '80%',
    }
    const after = executeRoundTrip(before, {
      type: 'UpdateResponsiveValue',
      nodeId: 'hero-main',
      property: 'width',
      breakpoint: 'desktop',
      value: '60%',
    })
    expect(findBuilderNode(after, 'hero-main')!.responsive.width).toEqual({
      base: '100%',
      tablet: '80%',
      desktop: '60%',
    })
  })

  it('binds and unbinds a data source property', () => {
    const before = createBuilderFixture()
    const bound = executeRoundTrip(before, {
      type: 'BindDataSource',
      nodeId: 'hero-main',
      property: 'heading',
      binding: { sourceId: 'profile', path: 'headline' },
    })
    expect(findBuilderNode(bound, 'hero-main')!.bindings.heading).toEqual({
      sourceId: 'profile',
      path: 'headline',
    })
    const unbound = executeRoundTrip(bound, {
      type: 'BindDataSource',
      nodeId: 'hero-main',
      property: 'heading',
      binding: null,
    })
    expect(findBuilderNode(unbound, 'hero-main')!.bindings).not.toHaveProperty('heading')
  })

  it('applies a theme and restores a cloned snapshot', () => {
    const before = createBuilderFixture()
    const themed = executeRoundTrip(before, {
      type: 'ApplyTheme',
      themeId: 'mint-light',
    })
    expect(themed.globalSettings.defaultThemeId).toBe('mint-light')

    const snapshot = createBuilderFixture()
    snapshot.globalSettings.defaultThemeId = 'rose-light'
    const restored = executeRoundTrip(themed, {
      type: 'RestoreSnapshot',
      document: snapshot,
    })
    snapshot.globalSettings.defaultThemeId = 'externally-mutated'
    expect(restored.globalSettings.defaultThemeId).toBe('rose-light')
  })

  it.each([
    ['missing parent', { type: 'InsertNode', parentId: 'missing', slot: 'default', index: 0, node: node('new') }],
    ['missing node', { type: 'RemoveNode', nodeId: 'missing' }],
    ['root removal', { type: 'RemoveNode', nodeId: 'home-page-root' }],
    ['root movement', { type: 'MoveNode', nodeId: 'home-page-root', parentId: 'home-hero-container', slot: 'default', index: 0 }],
    ['root duplication', { type: 'DuplicateNode', nodeId: 'home-page-root', newIds: { 'home-page-root': 'copy-root', 'home-hero-section': 'copy-section', 'home-hero-container': 'copy-container', 'hero-main': 'copy-hero' } }],
    ['duplicate insert ID', { type: 'InsertNode', parentId: 'home-hero-container', slot: 'default', index: 0, node: node('hero-main') }],
    ['unknown slot', { type: 'InsertNode', parentId: 'home-hero-container', slot: 'sidebar', index: 0, node: node('new') }],
    ['negative index', { type: 'InsertNode', parentId: 'home-hero-container', slot: 'default', index: -1, node: node('new') }],
    ['too-large index', { type: 'InsertNode', parentId: 'home-hero-container', slot: 'default', index: 2, node: node('new') }],
    ['illegal placement', { type: 'InsertNode', parentId: 'home-hero-section', slot: 'default', index: 0, node: node('new') }],
  ] as const)('rejects %s without mutating the document', (_label, command) => {
    const before = createBuilderFixture()
    const snapshot = structuredClone(before)
    expect(() => executeBuilderCommand(before, command, registry)).toThrow()
    expect(before).toEqual(snapshot)
  })

  it.each([
    ['incomplete mapping', { 'home-hero-container': 'copy-container' }],
    ['existing ID conflict', { 'home-hero-container': 'copy-container', 'hero-main': 'home-hero-section' }],
    ['duplicate mapped IDs', { 'home-hero-container': 'copy', 'hero-main': 'copy' }],
    ['extra mapping', { 'home-hero-container': 'copy-container', 'hero-main': 'copy-hero', ghost: 'copy-ghost' }],
  ])('rejects duplicate subtree with %s', (_label, newIds) => {
    const before = createBuilderFixture()
    expect(() => executeBuilderCommand(before, {
      type: 'DuplicateNode',
      nodeId: 'home-hero-container',
      newIds,
    }, registry)).toThrow()
  })

  it('rejects non-contiguous or mismatched wrapping and a wrapper that cannot accept children', () => {
    const before = createBuilderFixture()
    container(before).children.default!.push(node('hero-2'), node('hero-3'))

    expect(() => executeBuilderCommand(before, {
      type: 'WrapNodes', nodeIds: ['hero-main', 'hero-3'], parentId: 'home-hero-container', slot: 'default', index: 0,
      wrapper: node('stack', 'layout.stack', 'stack'),
    }, registry)).toThrow()
    expect(() => executeBuilderCommand(before, {
      type: 'WrapNodes', nodeIds: ['hero-main'], parentId: 'home-hero-section', slot: 'default', index: 0,
      wrapper: node('stack', 'layout.stack', 'stack'),
    }, registry)).toThrow()
    expect(() => executeBuilderCommand(before, {
      type: 'WrapNodes', nodeIds: ['hero-main'], parentId: 'home-hero-container', slot: 'default', index: 0,
      wrapper: node('hero-wrapper'),
    }, registry)).toThrow()
  })
})
