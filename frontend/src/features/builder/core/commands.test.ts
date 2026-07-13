import { describe, expect, it } from 'vitest'

import { createBuilderFixture } from './fixtures'
import { createFixtureRegistry } from './registry'
import type { BuilderDocument, BuilderJsonValue, BuilderNode } from './types'
import {
  executeBuilderCommand,
  findBuilderNode,
  type BuilderCommand,
} from './commands'
import { validateBuilderDocument } from './validation'

const registry = createFixtureRegistry()

function cloneForAssertion<T>(value: T): T {
  return structuredClone(value)
}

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
  command: Parameters<typeof executeBuilderCommand>[2],
) {
  const snapshot = structuredClone(before)
  const result = executeBuilderCommand(before, registry, command)
  if (command.type !== 'RestoreSnapshot') {
    expect(result.inverse.type).not.toBe('RestoreSnapshot')
  }
  expect(before).toEqual(snapshot)
  expect(
    executeBuilderCommand(result.document, registry, result.inverse).document,
  ).toEqual(before)
  return result.document
}

function container(document: BuilderDocument) {
  return findBuilderNode(document, 'home-hero-container')!
}

function defineOwn(
  record: Record<string, unknown>,
  key: string,
  value: unknown,
) {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

function createDeepDocument(depth = 6000) {
  const document = createBuilderFixture()
  const hero = findBuilderNode(document, 'hero-main')!
  let parent = container(document)
  for (let index = 0; index < depth; index += 1) {
    const isStack = index % 2 === 0
    const child = node(
      `deep-${index}`,
      isStack ? 'layout.stack' : 'layout.container',
      isStack ? 'stack' : 'container',
    )
    parent.children.default = [child]
    parent = child
  }
  parent.children.default = [hero]
  return document
}

describe('executeBuilderCommand', () => {
  it('updates props with shallow merge and explicit removeKeys without mutating input', () => {
    const before = createBuilderFixture()
    const originalRoot = before.pages[0]!.root
    const hero = findBuilderNode(before, 'hero-main')!
    hero.props.removed = 'old'

    const after = executeRoundTrip(before, {
      type: 'UpdateProps',
      nodeId: 'hero-main',
      patch: { alignment: 'center' },
      removeKeys: ['removed'],
    })

    expect(findBuilderNode(after, 'hero-main')!.props).toMatchObject({
      alignment: 'center',
    })
    expect(findBuilderNode(after, 'hero-main')!.props).not.toHaveProperty(
      'removed',
    )
    expect(after.pages[0]!.root).not.toBe(originalRoot)
    expect(after.globalSettings).toBe(before.globalSettings)
  })

  it('rejects undefined patch deletion and invalid removeKeys atomically', () => {
    const before = createBuilderFixture()
    const snapshot = structuredClone(before)
    expect(() =>
      executeBuilderCommand(before, registry, {
        type: 'UpdateProps',
        nodeId: 'hero-main',
        patch: { removed: undefined } as any,
      }),
    ).toThrow(/removeKeys/i)
    expect(() =>
      executeBuilderCommand(before, registry, {
        type: 'UpdateProps',
        nodeId: 'hero-main',
        patch: { alignment: 'x' },
        removeKeys: ['alignment'],
      }),
    ).toThrow(/overlap/i)
    expect(() =>
      executeBuilderCommand(before, registry, {
        type: 'UpdateProps',
        nodeId: 'hero-main',
        patch: {},
        removeKeys: ['x', 'x'],
      }),
    ).toThrow(/unique/i)
    expect(before).toEqual(snapshot)
  })

  it('rejects sparse, accessor, and non-enumerable removeKeys without invoking getters', () => {
    const before = createBuilderFixture()
    const sparse = new Array<string>(1)
    let getterCalls = 0
    const accessor: string[] = []
    Object.defineProperty(accessor, '0', {
      enumerable: true,
      configurable: true,
      get() {
        getterCalls += 1
        return 'subtitle'
      },
    })
    accessor.length = 1
    const nonEnumerable = ['subtitle']
    Object.defineProperty(nonEnumerable, '0', {
      value: 'subtitle',
      enumerable: false,
      writable: true,
      configurable: true,
    })

    for (const removeKeys of [sparse, accessor, nonEnumerable]) {
      expect(() =>
        executeBuilderCommand(before, registry, {
          type: 'UpdateProps',
          nodeId: 'hero-main',
          patch: {},
          removeKeys,
        }),
      ).toThrow(/removeKeys/i)
    }
    expect(getterCalls).toBe(0)
  })

  it('serializes explicit prop deletion and never loses it like undefined', () => {
    const command = {
      type: 'UpdateProps',
      nodeId: 'hero-main',
      patch: {},
      removeKeys: ['subtitle'],
    } satisfies BuilderCommand
    const wire = JSON.stringify(command)
    expect(JSON.parse(wire)).toEqual(command)
    expect(wire).toContain('removeKeys')
  })

  it('owns mutable prop and responsive command payloads', () => {
    const propValue = { color: 'mint' }
    const responsiveValue = { columns: 3 }
    const withProps = executeBuilderCommand(createBuilderFixture(), registry, {
      type: 'UpdateProps',
      nodeId: 'hero-main',
      patch: { appearance: propValue },
    }).document
    const withResponsive = executeBuilderCommand(withProps, registry, {
      type: 'UpdateResponsiveValue',
      nodeId: 'hero-main',
      property: 'layout',
      breakpoint: 'desktop',
      value: responsiveValue,
    }).document

    propValue.color = 'externally-mutated'
    responsiveValue.columns = 9
    expect(
      findBuilderNode(withResponsive, 'hero-main')!.props.appearance,
    ).toEqual({ color: 'mint' })
    expect(
      findBuilderNode(withResponsive, 'hero-main')!.responsive.layout!.desktop,
    ).toEqual({ columns: 3 })
  })

  it.each(['tablet', 'desktop'] as const)(
    'creates a serializable null base for the first %s override',
    (breakpoint) => {
      const before = createBuilderFixture()
      const result = executeBuilderCommand(before, registry, {
        type: 'UpdateResponsiveValue',
        nodeId: 'hero-main',
        property: 'newValue',
        breakpoint,
        value: 42,
      })
      const value = findBuilderNode(result.document, 'hero-main')!.responsive
        .newValue!
      expect(Object.hasOwn(value, 'base')).toBe(true)
      expect(value.base).toBeNull()
      expect(JSON.parse(JSON.stringify(value))).toEqual({
        base: null,
        [breakpoint]: 42,
      })
      expect(
        executeBuilderCommand(result.document, registry, result.inverse)
          .document,
      ).toEqual(before)
    },
  )

  it('preserves prototype-like business keys as own data properties', () => {
    const before = createBuilderFixture()
    const patch: Record<string, BuilderJsonValue> = {
      constructor: 'ctor',
      prototype: 'proto',
    }
    defineOwn(patch, '__proto__', { safe: true })
    const propsResult = executeBuilderCommand(before, registry, {
      type: 'UpdateProps',
      nodeId: 'hero-main',
      patch,
    })
    const props = findBuilderNode(propsResult.document, 'hero-main')!.props
    expect(Object.getPrototypeOf(props)).toBe(Object.prototype)
    expect(Object.hasOwn(props, '__proto__')).toBe(true)
    expect(props.__proto__).toEqual({ safe: true })
    expect(props.constructor).toBe('ctor')
    expect(props.prototype).toBe('proto')
    const propsRestored = executeBuilderCommand(
      propsResult.document,
      registry,
      propsResult.inverse,
    ).document
    expect(
      Object.hasOwn(
        findBuilderNode(propsRestored, 'hero-main')!.props,
        '__proto__',
      ),
    ).toBe(false)

    const bindingResult = executeBuilderCommand(
      propsResult.document,
      registry,
      {
        type: 'BindDataSource',
        nodeId: 'hero-main',
        property: '__proto__',
        binding: { sourceId: 'profile', path: 'name' },
      },
    )
    const responsiveResult = executeBuilderCommand(
      bindingResult.document,
      registry,
      {
        type: 'UpdateResponsiveValue',
        nodeId: 'hero-main',
        property: '__proto__',
        breakpoint: 'desktop',
        value: 'safe',
      },
    )
    const hero = findBuilderNode(responsiveResult.document, 'hero-main')!
    expect(Object.getPrototypeOf(hero.bindings)).toBe(Object.prototype)
    expect(Object.hasOwn(hero.bindings, '__proto__')).toBe(true)
    expect(hero.bindings.__proto__).toEqual({
      sourceId: 'profile',
      path: 'name',
    })
    expect(Object.getPrototypeOf(hero.responsive)).toBe(Object.prototype)
    expect(Object.hasOwn(hero.responsive, '__proto__')).toBe(true)
    expect(hero.responsive.__proto__!.desktop).toBe('safe')
    expect(JSON.parse(JSON.stringify(hero.props)).__proto__).toEqual({
      safe: true,
    })

    const responsiveRestored = executeBuilderCommand(
      responsiveResult.document,
      registry,
      responsiveResult.inverse,
    ).document
    expect(
      Object.hasOwn(
        findBuilderNode(responsiveRestored, 'hero-main')!.responsive,
        '__proto__',
      ),
    ).toBe(false)
    const bindingRestored = executeBuilderCommand(
      bindingResult.document,
      registry,
      bindingResult.inverse,
    ).document
    expect(
      Object.hasOwn(
        findBuilderNode(bindingRestored, 'hero-main')!.bindings,
        '__proto__',
      ),
    ).toBe(false)
  })

  it('updates and inverses a valid 6000-level tree without stack overflow', () => {
    const before = createDeepDocument()
    const result = executeBuilderCommand(before, registry, {
      type: 'UpdateProps',
      nodeId: 'hero-main',
      patch: { deep: true },
    })
    expect(findBuilderNode(result.document, 'hero-main')!.props.deep).toBe(true)
    const restored = executeBuilderCommand(
      result.document,
      registry,
      result.inverse,
    ).document
    expect(findBuilderNode(restored, 'hero-main')!.props.deep).toBeUndefined()
    expect(validateBuilderDocument(restored, registry)).toEqual([])
    let depth = 0
    let current = container(restored)
    while (current.id !== 'hero-main') {
      current = current.children.default![0]!
      depth += 1
    }
    expect(depth).toBe(6001)
    expect(result.inverse.type).not.toBe('RestoreSnapshot')
  })

  it('restores and owns a 6000-level snapshot without stack overflow', () => {
    const snapshot = createDeepDocument()
    const result = executeBuilderCommand(createBuilderFixture(), registry, {
      type: 'RestoreSnapshot',
      document: snapshot,
    })
    findBuilderNode(snapshot, 'hero-main')!.props.external = true
    expect(
      findBuilderNode(result.document, 'hero-main')!.props.external,
    ).toBeUndefined()
    expect(findBuilderNode(result.document, 'hero-main')).toBeDefined()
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
    const command = {
      type: 'WrapNodes',
      nodeIds: ['hero-main', 'hero-secondary'],
      parentId: 'home-hero-container',
      slot: 'default',
      index: 0,
      wrapper,
    } satisfies BuilderCommand
    const result = executeBuilderCommand(before, registry, command)
    expect(result.inverse.type).toBe('UnwrapNodes')
    const after = result.document
    expect(container(after).children.default!.map(({ id }) => id)).toEqual([
      'hero-stack',
    ])
    expect(
      findBuilderNode(after, 'hero-stack')!.children.default!.map(
        ({ id }) => id,
      ),
    ).toEqual(['hero-main', 'hero-secondary'])
    expect(
      executeBuilderCommand(after, registry, result.inverse).document,
    ).toEqual(before)
  })

  it('rejects an UnwrapNodes inverse when the wrapper moved and leaves input unchanged', () => {
    const before = createBuilderFixture()
    container(before).children.default!.push(node('hero-secondary'))
    const wrapped = executeBuilderCommand(before, registry, {
      type: 'WrapNodes',
      nodeIds: ['hero-main'],
      parentId: 'home-hero-container',
      slot: 'default',
      index: 1,
      wrapper: node('hero-stack', 'layout.stack', 'stack'),
    })
    expect(wrapped.inverse.type).toBe('UnwrapNodes')
    const moved = executeBuilderCommand(wrapped.document, registry, {
      type: 'MoveNode',
      nodeId: 'hero-stack',
      parentId: 'home-hero-container',
      slot: 'default',
      index: 0,
    }).document
    const snapshot = cloneForAssertion(moved)

    expect(() =>
      executeBuilderCommand(moved, registry, wrapped.inverse),
    ).toThrow(/expected position/i)
    expect(moved).toEqual(snapshot)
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
    expect(
      container(movedForward).children.default!.map(({ id }) => id),
    ).toEqual(['hero-2', 'hero-3', 'hero-main'])

    const backward = structuredClone(forward)
    const movedBackward = executeRoundTrip(backward, {
      type: 'MoveNode',
      nodeId: 'hero-3',
      parentId: 'home-hero-container',
      slot: 'default',
      index: 0,
    })
    expect(
      container(movedBackward).children.default!.map(({ id }) => id),
    ).toEqual(['hero-3', 'hero-main', 'hero-2'])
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
    expect(
      findBuilderNode(after, 'target-stack')!.children.default![0]!.id,
    ).toBe('hero-main')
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
    expect(findBuilderNode(unbound, 'hero-main')!.bindings).not.toHaveProperty(
      'heading',
    )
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
    [
      'missing parent',
      {
        type: 'InsertNode',
        parentId: 'missing',
        slot: 'default',
        index: 0,
        node: node('new'),
      },
    ],
    ['missing node', { type: 'RemoveNode', nodeId: 'missing' }],
    ['root removal', { type: 'RemoveNode', nodeId: 'home-page-root' }],
    [
      'root movement',
      {
        type: 'MoveNode',
        nodeId: 'home-page-root',
        parentId: 'home-hero-container',
        slot: 'default',
        index: 0,
      },
    ],
    [
      'root duplication',
      {
        type: 'DuplicateNode',
        nodeId: 'home-page-root',
        newIds: {
          'home-page-root': 'copy-root',
          'home-hero-section': 'copy-section',
          'home-hero-container': 'copy-container',
          'hero-main': 'copy-hero',
        },
      },
    ],
    [
      'duplicate insert ID',
      {
        type: 'InsertNode',
        parentId: 'home-hero-container',
        slot: 'default',
        index: 0,
        node: node('hero-main'),
      },
    ],
    [
      'unknown slot',
      {
        type: 'InsertNode',
        parentId: 'home-hero-container',
        slot: 'sidebar',
        index: 0,
        node: node('new'),
      },
    ],
    [
      'negative index',
      {
        type: 'InsertNode',
        parentId: 'home-hero-container',
        slot: 'default',
        index: -1,
        node: node('new'),
      },
    ],
    [
      'too-large index',
      {
        type: 'InsertNode',
        parentId: 'home-hero-container',
        slot: 'default',
        index: 2,
        node: node('new'),
      },
    ],
    [
      'illegal placement',
      {
        type: 'InsertNode',
        parentId: 'home-hero-section',
        slot: 'default',
        index: 0,
        node: node('new'),
      },
    ],
  ] as const)('rejects %s without mutating the document', (_label, command) => {
    const before = createBuilderFixture()
    const snapshot = structuredClone(before)
    expect(() => executeBuilderCommand(before, registry, command)).toThrow()
    expect(before).toEqual(snapshot)
  })

  it.each([
    ['incomplete mapping', { 'home-hero-container': 'copy-container' }],
    [
      'existing ID conflict',
      {
        'home-hero-container': 'copy-container',
        'hero-main': 'home-hero-section',
      },
    ],
    [
      'duplicate mapped IDs',
      { 'home-hero-container': 'copy', 'hero-main': 'copy' },
    ],
    [
      'extra mapping',
      {
        'home-hero-container': 'copy-container',
        'hero-main': 'copy-hero',
        ghost: 'copy-ghost',
      },
    ],
  ])('rejects duplicate subtree with %s', (_label, newIds) => {
    const before = createBuilderFixture()
    expect(() =>
      executeBuilderCommand(before, registry, {
        type: 'DuplicateNode',
        nodeId: 'home-hero-container',
        newIds,
      }),
    ).toThrow()
  })

  it('rejects non-contiguous or mismatched wrapping and a wrapper that cannot accept children', () => {
    const before = createBuilderFixture()
    container(before).children.default!.push(node('hero-2'), node('hero-3'))

    expect(() =>
      executeBuilderCommand(before, registry, {
        type: 'WrapNodes',
        nodeIds: ['hero-main', 'hero-3'],
        parentId: 'home-hero-container',
        slot: 'default',
        index: 0,
        wrapper: node('stack', 'layout.stack', 'stack'),
      }),
    ).toThrow()
    expect(() =>
      executeBuilderCommand(before, registry, {
        type: 'WrapNodes',
        nodeIds: ['hero-main'],
        parentId: 'home-hero-section',
        slot: 'default',
        index: 0,
        wrapper: node('stack', 'layout.stack', 'stack'),
      }),
    ).toThrow()
    expect(() =>
      executeBuilderCommand(before, registry, {
        type: 'WrapNodes',
        nodeIds: ['hero-main'],
        parentId: 'home-hero-container',
        slot: 'default',
        index: 0,
        wrapper: node('hero-wrapper'),
      }),
    ).toThrow()
  })
})
