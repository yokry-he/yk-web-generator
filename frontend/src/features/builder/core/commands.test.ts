import { describe, expect, it } from 'vitest'

import { createBuilderFixture } from './fixtures'
import { createFixtureRegistry } from './registry'
import type {
  BuilderDocument,
  BuilderJsonValue,
  BuilderNode,
  BuilderPage,
} from './types'
import {
  assertPublicBuilderCommandShape,
  executeBuilderCommand,
  findBuilderNode,
  type BuilderCommand,
  type PublicBuilderCommand,
} from './commands'
import { validateBuilderDocument } from './validation'

const registry = createFixtureRegistry()

describe('assertPublicBuilderCommandShape', () => {
  it.each([
    [{ type: 'RemoveNode', nodeId: 'hero-main', extra: true }, 'unknown top-level field'],
    [{ type: 'RestoreSnapshot', document: createBuilderFixture() }, 'inverse-only command'],
    [{ type: 'UpdatePage', pageId: 'home-page', patch: { title: 'x', unknown: true } }, 'unknown page patch field'],
    [{ type: 'UpdatePage', pageId: 'home-page', patch: { seo: { title: 'x' } } }, 'incomplete SEO'],
    [{ type: 'MovePage', pageId: 'home-page', index: -1 }, 'negative page index'],
    [{ type: 'UpdateVisibility', nodeId: 'hero-main', visibility: { base: true, mobile: false } }, 'unknown visibility field'],
    [{ type: 'UpdateEffects', nodeId: 'hero-main', effects: [{ id: '', enabled: true, intensity: 'low', options: { nested: {} } }] }, 'nested effect option'],
    [{ type: 'UpdateProps', nodeId: 'hero-main', patch: { title: 'x' }, removeKeys: ['title'] }, 'overlapping prop removal'],
    [{ type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'layout', breakpoint: 'wide', value: 1 }, 'invalid breakpoint'],
    [{ type: 'BindDataSource', nodeId: 'hero-main', property: 'title', binding: { sourceId: 'x', path: 'x', extra: true } }, 'unknown binding field'],
    [{ type: 'DuplicateNode', nodeId: 'hero-main', newIds: { a: 'same', b: 'same' } }, 'duplicate target ID'],
    [{ type: 'WrapNodes', nodeIds: ['a', 'a'], parentId: 'p', slot: 'default', index: 0, wrapper: node('wrapper') }, 'duplicate wrap ID'],
    [{ type: 'AddPage', page: { id: 'broken' } }, 'malformed page'],
    [{ type: 'InsertNode', parentId: 'p', slot: 'default', index: 0, node: { id: 'broken' } }, 'malformed inserted node'],
  ] as Array<[unknown, string]>)('rejects %s (%s)', (command) => {
    expect(() => assertPublicBuilderCommandShape(command)).toThrow()
  })

  it('accepts every public command family without document-relative checks', () => {
    const commands: PublicBuilderCommand[] = [
      { type: 'AddPage', page: notesPageFixture() },
      { type: 'UpdatePage', pageId: 'page', patch: { title: '', seo: { title: '', description: '' } } },
      { type: 'MovePage', pageId: 'page', index: 0 },
      { type: 'RemovePage', pageId: 'page' },
      { type: 'UpdateVisibility', nodeId: 'node', visibility: { base: true, tablet: false } },
      { type: 'UpdateEffects', nodeId: 'node', effects: [{ id: '', enabled: true, intensity: 'low', options: { delay: 1 } }] },
      { type: 'InsertNode', parentId: 'parent', slot: 'default', index: 0, node: node('inserted') },
      { type: 'MoveNode', nodeId: 'node', parentId: 'parent', slot: 'default', index: 0 },
      { type: 'RemoveNode', nodeId: 'node' },
      { type: 'DuplicateNode', nodeId: 'node', newIds: { node: 'copy' } },
      { type: 'WrapNodes', nodeIds: ['node'], parentId: 'parent', slot: 'default', index: 0, wrapper: node('wrapper', 'layout.container', 'container') },
      { type: 'UpdateProps', nodeId: 'node', patch: { nested: { ok: true } }, removeKeys: ['old'] },
      { type: 'UpdateResponsiveValue', nodeId: 'node', property: 'layout', breakpoint: 'mobile', value: { columns: 1 } },
      { type: 'BindDataSource', nodeId: 'node', property: 'title', binding: { sourceId: 'source', path: 'title' } },
      { type: 'ApplyTheme', themeId: 'theme' },
    ]
    for (const command of commands) expect(() => assertPublicBuilderCommandShape(command)).not.toThrow()
  })

  it('validates a 5000-node inserted subtree iteratively', () => {
    const root = node('deep-root', 'layout.container', 'container')
    let parent = root
    for (let index = 0; index < 5000; index += 1) {
      const child = node(`deep-command-${index}`, 'layout.container', 'container')
      parent.children.default = [child]
      parent = child
    }
    expect(() => assertPublicBuilderCommandShape({ type: 'InsertNode', parentId: 'parent', slot: 'default', index: 0, node: root })).not.toThrow()
  })

  it('rejects hostile command accessors and proxies without invoking getters', () => {
    let getterCalls = 0
    const accessor = { type: 'RemoveNode' }
    Object.defineProperty(accessor, 'nodeId', { enumerable: true, get() { getterCalls += 1; return 'hero-main' } })
    expect(() => assertPublicBuilderCommandShape(accessor)).toThrow()
    expect(getterCalls).toBe(0)
    const proxy = new Proxy({ type: 'RemoveNode', nodeId: 'hero-main' }, { ownKeys() { throw new Error('SHAPE SECRET') } })
    expect(() => assertPublicBuilderCommandShape(proxy)).toThrow()
  })

  it('keeps responsive command values typed as unknown while rejecting non-JSON values at runtime', () => {
    const unknownValue: unknown = Symbol('runtime-only')
    const command: BuilderCommand = {
      type: 'UpdateResponsiveValue',
      nodeId: 'hero-main',
      property: 'layout',
      breakpoint: 'mobile',
      value: unknownValue,
    }
    expect(() => assertPublicBuilderCommandShape(command)).toThrow()
    expect(() => executeBuilderCommand(createBuilderFixture(), registry, command)).toThrow()
    expect(() => assertPublicBuilderCommandShape({ ...command, value: { columns: 1 } })).not.toThrow()
  })

  it('strictly discriminates responsive override and clear command shapes', () => {
    const base = { type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'gap', breakpoint: 'tablet' }
    expect(() => assertPublicBuilderCommandShape({ ...base, clear: true })).not.toThrow()
    for (const command of [
      base,
      { ...base, clear: false },
      { ...base, clear: true, value: 12 },
      { ...base, clear: true, unknown: true },
      { ...base, breakpoint: 'mobile', clear: true },
    ]) expect(() => assertPublicBuilderCommandShape(command)).toThrow()

    let getterCalls = 0
    const hostile = { ...base }
    Object.defineProperty(hostile, 'clear', { enumerable: true, get() { getterCalls += 1; return true } })
    expect(() => assertPublicBuilderCommandShape(hostile)).toThrow()
    expect(getterCalls).toBe(0)
  })
})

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

function notesPageFixture(): BuilderPage {
  const page = structuredClone(createBuilderFixture().pages[0]!)
  page.id = 'page-notes'
  page.key = 'notes'
  page.title = 'Notebook'
  page.routePath = '/notebook'
  page.sortOrder = 1
  const stack = [page.root]
  while (stack.length > 0) {
    const current = stack.pop()!
    current.id = `notes-${current.id}`
    for (const children of Object.values(current.children)) stack.push(...children)
  }
  return page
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
  it('adds, updates, reorders, and removes a non-home page through commands', () => {
    let document = executeRoundTrip(createBuilderFixture(), {
      type: 'AddPage',
      page: notesPageFixture(),
    })
    expect(document.pages.map((page) => [page.id, page.sortOrder])).toEqual([
      ['home-page', 0],
      ['page-notes', 1],
    ])
    document = executeRoundTrip(document, {
      type: 'UpdatePage',
      pageId: 'page-notes',
      patch: {
        title: 'Notes',
        routePath: '/notes',
        seo: { title: 'Notes SEO', description: 'Notes description' },
      },
    })
    document = executeRoundTrip(document, {
      type: 'MovePage',
      pageId: 'page-notes',
      index: 0,
    })
    expect(document.pages.map((page) => [page.id, page.sortOrder])).toEqual([
      ['page-notes', 0],
      ['home-page', 1],
    ])
    document = executeRoundTrip(document, {
      type: 'RemovePage',
      pageId: 'page-notes',
    })
    expect(document.pages.some((page) => page.id === 'page-notes')).toBe(false)
    expect(() => executeBuilderCommand(document, registry, { type: 'RemovePage', pageId: 'home-page' })).toThrow(/home page/i)
  })

  it('enforces page invariants and owns page and SEO payloads', () => {
    const page = notesPageFixture()
    const added = executeBuilderCommand(createBuilderFixture(), registry, { type: 'AddPage', page })
    page.title = 'mutated'
    page.seo.title = 'mutated'
    expect(added.document.pages[1]!.title).toBe('Notebook')
    expect(added.document.pages[1]!.seo.title).not.toBe('mutated')
    const seo = { title: 'Owned', description: 'Owned description' }
    const updated = executeBuilderCommand(added.document, registry, { type: 'UpdatePage', pageId: 'page-notes', patch: { seo } })
    seo.title = 'mutated'
    expect(updated.document.pages[1]!.seo.title).toBe('Owned')
    expect(() => executeBuilderCommand(updated.document, registry, { type: 'UpdatePage', pageId: 'page-notes', patch: {} })).toThrow(/at least one/i)
    expect(() => executeBuilderCommand(updated.document, registry, { type: 'UpdatePage', pageId: 'home-page', patch: { routePath: '/moved-home' } })).toThrow(/home page/i)
    expect(() => executeBuilderCommand(updated.document, registry, { type: 'UpdatePage', pageId: 'page-notes', patch: { routePath: '/' } })).toThrow(/home page|route/i)
    expect(() => executeBuilderCommand(updated.document, registry, { type: 'MovePage', pageId: 'page-notes', index: 2 })).toThrow(/range/i)

    const nonCanonical = structuredClone(updated.document)
    nonCanonical.pages[0]!.sortOrder = 9
    nonCanonical.pages[1]!.sortOrder = 7
    const normalized = executeBuilderCommand(nonCanonical, registry, { type: 'UpdatePage', pageId: 'page-notes', patch: { title: 'Normalized' } })
    expect(normalized.document.pages.map((entry) => entry.sortOrder)).toEqual([0, 1])
    expect(executeBuilderCommand(normalized.document, registry, normalized.inverse).document).toEqual(nonCanonical)
  })

  it('updates visibility and effects without using props and owns both directions', () => {
    const visibility = { base: false, tablet: true }
    const effects = [{ id: 'scroll-reveal', enabled: true, intensity: 'medium' as const, options: { delay: 120, once: true } }]
    const visible = executeBuilderCommand(createBuilderFixture(), registry, { type: 'UpdateVisibility', nodeId: 'hero-main', visibility })
    const effected = executeBuilderCommand(visible.document, registry, { type: 'UpdateEffects', nodeId: 'hero-main', effects })
    visibility.base = true
    effects[0]!.options.delay = 999
    expect(findBuilderNode(effected.document, 'hero-main')!.visibility).toEqual({ base: false, tablet: true })
    expect(findBuilderNode(effected.document, 'hero-main')!.effects[0]).toEqual({ id: 'scroll-reveal', enabled: true, intensity: 'medium', options: { delay: 120, once: true } })
    expect(executeBuilderCommand(effected.document, registry, effected.inverse).document).toEqual(visible.document)
    expect(executeBuilderCommand(visible.document, registry, visible.inverse).document).toEqual(createBuilderFixture())
  })

  it('rejects invalid visibility and effect shapes atomically', () => {
    const before = createBuilderFixture()
    for (const visibility of [{}, { base: 'yes' }, { base: true, tablet: 1 }]) {
      expect(() => executeBuilderCommand(before, registry, { type: 'UpdateVisibility', nodeId: 'hero-main', visibility: visibility as any })).toThrow(/visibility/i)
    }
    for (const effects of [
      [{ id: 'x', enabled: true, intensity: 'invalid', options: {} }],
      [{ id: 'x', enabled: true, intensity: 'low', options: { nested: {} } }],
      [{ id: 'x', enabled: true, intensity: 'low', options: { n: NaN } }],
      new Array(1),
    ]) {
      expect(() => executeBuilderCommand(before, registry, { type: 'UpdateEffects', nodeId: 'hero-main', effects: effects as any })).toThrow(/effects/i)
    }
  })

  it('rejects hostile visibility and effects containers without invoking accessors', () => {
    const before = createBuilderFixture()
    let getterCalls = 0
    let indexGetterCalls = 0
    const accessorOptions = {}
    Object.defineProperty(accessorOptions, 'delay', {
      enumerable: true,
      get() {
        getterCalls += 1
        return 100
      },
    })
    const cyclicOptions: Record<string, unknown> = {}
    cyclicOptions.self = cyclicOptions
    const customOptions = Object.create({ inherited: true })
    customOptions.delay = 100
    const namedEffects = [{ id: 'x', enabled: true, intensity: 'low', options: {} }]
    Object.defineProperty(namedEffects, 'named', { value: true, enumerable: true })
    const accessorEffects: any[] = []
    Object.defineProperty(accessorEffects, '0', {
      enumerable: true,
      configurable: true,
      get() {
        indexGetterCalls += 1
        return { id: 'x', enabled: true, intensity: 'low', options: {} }
      },
    })
    accessorEffects.length = 1
    const nonWritableEffects = [{ id: 'x', enabled: true, intensity: 'low', options: {} }]
    Object.defineProperty(nonWritableEffects, '0', {
      value: nonWritableEffects[0],
      enumerable: true,
      writable: false,
      configurable: true,
    })
    for (const effects of [
      [{ id: 'x', enabled: true, intensity: 'low', options: accessorOptions }],
      [{ id: 'x', enabled: true, intensity: 'low', options: cyclicOptions }],
      [{ id: 'x', enabled: true, intensity: 'low', options: customOptions }],
      [{ id: 'x', enabled: true, intensity: 'low', options: [] }],
      [{ id: 'x', enabled: true, intensity: 'low', options: { n: Infinity } }],
      namedEffects,
      accessorEffects,
      nonWritableEffects,
    ]) {
      expect(() => executeBuilderCommand(before, registry, { type: 'UpdateEffects', nodeId: 'hero-main', effects: effects as any })).toThrow(/effects/i)
    }
    expect(getterCalls).toBe(0)
    expect(indexGetterCalls).toBe(0)

    const visibility = { base: true }
    Object.defineProperty(visibility, 'extra', { value: true, enumerable: true })
    expect(() => executeBuilderCommand(before, registry, { type: 'UpdateVisibility', nodeId: 'hero-main', visibility: visibility as any })).toThrow(/visibility/i)
    const accessorVisibility = {}
    Object.defineProperty(accessorVisibility, 'base', {
      enumerable: true,
      get() {
        getterCalls += 1
        return true
      },
    })
    expect(() => executeBuilderCommand(before, registry, { type: 'UpdateVisibility', nodeId: 'hero-main', visibility: accessorVisibility as any })).toThrow(/visibility/i)
    expect(getterCalls).toBe(0)
  })

  it('keeps inverse visibility and effects isolated from input and output mutations', () => {
    const before = createBuilderFixture()
    const hero = findBuilderNode(before, 'hero-main')!
    hero.effects = [{ id: 'old', enabled: true, intensity: 'low', options: { delay: 10 } }]
    const visibilityResult = executeBuilderCommand(before, registry, { type: 'UpdateVisibility', nodeId: 'hero-main', visibility: { base: false } })
    hero.visibility.base = false
    expect(findBuilderNode(executeBuilderCommand(visibilityResult.document, registry, visibilityResult.inverse).document, 'hero-main')!.visibility.base).toBe(true)

    const effectsResult = executeBuilderCommand(before, registry, { type: 'UpdateEffects', nodeId: 'hero-main', effects: [{ id: 'new', enabled: true, intensity: 'medium', options: { delay: 20 } }] })
    ;(hero.effects[0]!.options as { delay: number }).delay = 999
    findBuilderNode(effectsResult.document, 'hero-main')!.effects[0]!.options.delay = 777
    const restored = executeBuilderCommand(effectsResult.document, registry, effectsResult.inverse).document
    expect(findBuilderNode(restored, 'hero-main')!.effects[0]!.options.delay).toBe(10)
  })

  it('clones repeated effects and options into independent output entries', () => {
    const before = createBuilderFixture()
    const oldOptions = { delay: 5 }
    const oldEffect = { id: 'old-shared', enabled: true, intensity: 'low' as const, options: oldOptions }
    findBuilderNode(before, 'hero-main')!.effects = [oldEffect, oldEffect]
    const options = { delay: 10 }
    const effect = { id: 'shared', enabled: true, intensity: 'low' as const, options }
    const effects = [effect, effect]
    const result = executeBuilderCommand(before, registry, { type: 'UpdateEffects', nodeId: 'hero-main', effects })
    const output = findBuilderNode(result.document, 'hero-main')!.effects
    output[0]!.options.delay = 99
    expect(output[1]!.options.delay).toBe(10)
    expect(options.delay).toBe(10)
    expect(output[0]).not.toBe(output[1])
    expect(output[0]!.options).not.toBe(output[1]!.options)
    if (result.inverse.type !== 'UpdateEffects') throw new Error(`unexpected inverse ${result.inverse.type}`)
    result.inverse.effects[0]!.options.delay = 77
    expect(result.inverse.effects[1]!.options.delay).toBe(5)
    expect(oldOptions.delay).toBe(5)
  })

  it('does not invoke an effects array subclass map override', () => {
    let mapCalls = 0
    class EffectsArray<T> extends Array<T> {
      map<U>(_callbackfn: (value: T, index: number, array: T[]) => U, _thisArg?: unknown): U[] {
        mapCalls += 1
        throw new Error('overridden map must not be called')
      }
    }
    const options = { delay: 10 }
    const effect = { id: 'subclassed', enabled: true, intensity: 'low' as const, options }
    const effects = new EffectsArray<typeof effect>(effect, effect)
    const result = executeBuilderCommand(createBuilderFixture(), registry, { type: 'UpdateEffects', nodeId: 'hero-main', effects })
    const output = findBuilderNode(result.document, 'hero-main')!.effects
    output[0]!.options.delay = 99
    expect(mapCalls).toBe(0)
    expect(output[1]!.options.delay).toBe(10)
    expect(output[0]).not.toBe(output[1])
    expect(output[0]!.options).not.toBe(output[1]!.options)
  })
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

  it('clears one responsive override idempotently and restores it through the inverse', () => {
    const before = createBuilderFixture()
    findBuilderNode(before, 'hero-main')!.responsive.width = {
      base: '100%', tablet: '80%', desktop: '60%',
    }
    const command = {
      type: 'UpdateResponsiveValue' as const,
      nodeId: 'hero-main', property: 'width', breakpoint: 'tablet' as const, clear: true as const,
    }
    const result = executeBuilderCommand(before, registry, command)
    expect(findBuilderNode(result.document, 'hero-main')!.responsive.width).toEqual({
      base: '100%', desktop: '60%',
    })
    expect(executeBuilderCommand(result.document, registry, result.inverse).document).toEqual(before)

    const repeated = executeBuilderCommand(result.document, registry, command)
    expect(repeated.document).toEqual(result.document)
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
