import { describe, expect, it } from 'vitest'

import { createBuilderFixture } from './fixtures'
import { ComponentRegistry, createFixtureRegistry } from './registry'
import type { BuilderDocument, BuilderNode } from './types'
import { assertPersistedBuilderShape, validateBuilderDocument } from './validation'

const registry = createFixtureRegistry()

function validate(document: unknown) {
  return validateBuilderDocument(document, registry)
}

function expectError(document: BuilderDocument, code: string, path?: string) {
  const errors = validate(document)
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code,
        ...(path === undefined ? {} : { path }),
      }),
    ]),
  )
}

function homeNodes(document: BuilderDocument) {
  const root = document.pages[0]!.root
  const section = root.children.default![0]!
  const container = section.children.default![0]!
  const hero = container.children.default![0]!
  return { root, section, container, hero }
}

function cloneNode(node: BuilderNode, id: string): BuilderNode {
  return structuredClone({ ...node, id })
}

describe('validateBuilderDocument', () => {
  it('exports iterative persisted node/json/effect shape validation', () => {
    const document = createBuilderFixture()
    const root = document.pages[0]!.root
    const template = structuredClone(root)
    template.children = { default: [] }
    let parent = root
    for (let index = 0; index < 5000; index += 1) {
      const child = structuredClone(template)
      child.id = `shape-deep-${index}`
      child.children = { default: [] }
      parent.children.default = [child]
      parent = child
    }
    expect(() => assertPersistedBuilderShape(root, 'node')).not.toThrow()
    expect(() => assertPersistedBuilderShape({ nested: [1, true, null] }, 'json')).not.toThrow()
    expect(() => assertPersistedBuilderShape({ id: '', enabled: true, intensity: 'low', options: {} }, 'effect')).not.toThrow()

    let getterCalls = 0
    const hostile = { id: 'x' }
    Object.defineProperty(hostile, 'kind', { enumerable: true, get() { getterCalls += 1; return 'component' } })
    expect(() => assertPersistedBuilderShape(hostile, 'node')).toThrow()
    expect(getterCalls).toBe(0)
  })

  it.each(['id', 'kind', 'componentType', 'componentVersion'] as const)(
    'rejects a node %s accessor without invoking its getter',
    (field) => {
      const document = createBuilderFixture()
      const hero = homeNodes(document).hero
      const original = hero[field]
      let getterCalls = 0
      Object.defineProperty(hero, field, {
        enumerable: true,
        configurable: true,
        get() {
          getterCalls += 1
          return original
        },
      })

      expect(validate(document)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'document_shape_invalid',
            path: expect.stringMatching(new RegExp(`\\.${field}$`)),
          }),
        ]),
      )
      expect(getterCalls).toBe(0)
    },
  )

  it.each(['id', 'key', 'routePath', 'root'] as const)(
    'rejects a page %s accessor without invoking its getter',
    (field) => {
      const document = createBuilderFixture()
      const page = document.pages[0]!
      const original = page[field]
      let getterCalls = 0
      Object.defineProperty(page, field, {
        enumerable: true,
        configurable: true,
        get() {
          getterCalls += 1
          return original
        },
      })

      expect(validate(document)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'document_shape_invalid',
            path: `pages[0].${field}`,
          }),
        ]),
      )
      expect(getterCalls).toBe(0)
    },
  )

  it.each([
    ['revision', (document: BuilderDocument) => document, 'revision'],
    ['page key', (document: BuilderDocument) => document.pages[0]!, 'key'],
    ['node id', (document: BuilderDocument) => homeNodes(document).hero, 'id'],
  ] as const)(
    'rejects a non-enumerable required %s',
    (_label, select, field) => {
      const document = createBuilderFixture()
      const owner = select(document) as unknown as Record<string, unknown>
      const original = Object.getOwnPropertyDescriptor(owner, field)!.value
      Object.defineProperty(owner, field, {
        value: original,
        enumerable: false,
        writable: true,
        configurable: true,
      })

      expect(validate(document)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'document_shape_invalid' }),
        ]),
      )
    },
  )

  it.each([
    [
      'document revision',
      (value: any) => {
        value.revision = 'bad'
      },
      'revision',
    ],
    [
      'nested unknown field',
      (value: any) => {
        value.globalSettings.typography.Display = 'bad'
      },
      'globalSettings.typography.Display',
    ],
    [
      'missing nested field',
      (value: any) => {
        delete value.pages[0].seo.description
      },
      'pages[0].seo.description',
    ],
    [
      'invalid responsive value',
      (value: any) => {
        value.pages[0].root.visibility.base = undefined
      },
      'pages[0].root.visibility.base',
    ],
    [
      'invalid JSON data',
      (value: any) => {
        value.dataSources.profile = () => true
      },
      'dataSources.profile',
    ],
  ])(
    'rejects complete persisted shape violations: %s',
    (_label, mutate, path) => {
      const document: unknown = createBuilderFixture()
      mutate(document)
      expect(validate(document)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'document_shape_invalid', path }),
        ]),
      )
    },
  )

  it('rejects cyclic JSON values without throwing or mutating', () => {
    const document = createBuilderFixture() as unknown as Record<
      string,
      unknown
    >
    const dataSources = document.dataSources as Record<string, unknown>
    dataSources.loop = dataSources
    expect(() => validate(document)).not.toThrow()
    expect(validate(document)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'document_shape_invalid',
          path: 'dataSources.loop.loop',
        }),
      ]),
    )
  })

  it('rejects cyclic node trees without hanging or overflowing', () => {
    const document = createBuilderFixture()
    const root = document.pages[0]!.root
    root.children.loop = [root]

    expect(() => validate(document)).not.toThrow()
    expect(validate(document)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'document_shape_invalid',
          path: 'pages[0].root.children.loop[0]',
        }),
      ]),
    )
  })
  it('accepts the valid builder fixture without mutating it', () => {
    const document = createBuilderFixture()
    const snapshot = structuredClone(document)

    expect(validate(document)).toEqual([])
    expect(document).toEqual(snapshot)
  })

  it('requires exactly one home page', () => {
    const missing = createBuilderFixture()
    missing.pages = []
    expectError(missing, 'home_page_required', 'pages')

    const duplicate = createBuilderFixture()
    duplicate.pages.push({
      ...structuredClone(duplicate.pages[0]!),
      id: 'second-home',
      key: 'second-home',
    })
    expectError(duplicate, 'home_page_duplicate', 'pages[1].routePath')
  })

  it.each([
    ['page ID', 'id', 'page_id_duplicate', 'pages[1].id'],
    ['page key', 'key', 'page_key_duplicate', 'pages[1].key'],
    ['route', 'routePath', 'page_route_duplicate', 'pages[1].routePath'],
  ] as const)('rejects a duplicate %s', (_label, property, code, path) => {
    const document = createBuilderFixture()
    const second = structuredClone(document.pages[0]!)
    second.id = 'about-page'
    second.key = 'about'
    second.routePath = '/about'
    second.root.id = 'about-page-root'
    second[property] = document.pages[0]![property]
    document.pages.push(second)

    expectError(document, code, path)
  })

  it('requires routes to start with a slash', () => {
    const document = createBuilderFixture()
    document.pages[0]!.routePath = 'home'

    expectError(document, 'page_route_invalid', 'pages[0].routePath')
  })

  it('requires page roots to use the page-root node kind', () => {
    const document = createBuilderFixture()
    document.pages[0]!.root.kind = 'section'

    expectError(document, 'page_root_kind_invalid', 'pages[0].root.kind')
  })

  it('rejects duplicate node IDs across the whole document', () => {
    const document = createBuilderFixture()
    const { root, hero } = homeNodes(document)
    hero.id = root.id

    expectError(
      document,
      'node_id_duplicate',
      'pages[0].root.children.default[0].children.default[0].children.default[0].id',
    )
  })

  it('reports unknown component types and unsupported exact versions', () => {
    const unknown = createBuilderFixture()
    homeNodes(unknown).hero.componentType = 'content.unknown'
    expectError(
      unknown,
      'component_unknown',
      'pages[0].root.children.default[0].children.default[0].children.default[0].componentType',
    )

    const unsupported = createBuilderFixture()
    homeNodes(unsupported).hero.componentVersion = 2
    expectError(
      unsupported,
      'component_version_unsupported',
      'pages[0].root.children.default[0].children.default[0].children.default[0].componentVersion',
    )
  })

  it('requires node kind to match the registered component descriptor', () => {
    const document = createBuilderFixture()
    homeNodes(document).hero.kind = 'container'

    expectError(
      document,
      'node_kind_mismatch',
      'pages[0].root.children.default[0].children.default[0].children.default[0].kind',
    )
  })

  it.each([
    ['missing node ID', 'id', undefined, 'document_shape_invalid', 'id'],
    ['empty node ID', 'id', '', 'node_id_invalid', 'id'],
    [
      'missing component type',
      'componentType',
      undefined,
      'document_shape_invalid',
      'componentType',
    ],
    [
      'empty component type',
      'componentType',
      '',
      'component_type_invalid',
      'componentType',
    ],
    ['unknown node kind', 'kind', 'widget', 'node_kind_invalid', 'kind'],
    ['numeric node kind', 'kind', 1, 'node_kind_invalid', 'kind'],
    [
      'string component version',
      'componentVersion',
      '1',
      'component_version_invalid',
      'componentVersion',
    ],
    [
      'zero component version',
      'componentVersion',
      0,
      'component_version_invalid',
      'componentVersion',
    ],
    [
      'negative component version',
      'componentVersion',
      -1,
      'component_version_invalid',
      'componentVersion',
    ],
    [
      'fractional component version',
      'componentVersion',
      1.5,
      'component_version_invalid',
      'componentVersion',
    ],
    [
      'non-finite component version',
      'componentVersion',
      Infinity,
      'component_version_invalid',
      'componentVersion',
    ],
    [
      'unsafe component version',
      'componentVersion',
      Number.MAX_SAFE_INTEGER + 1,
      'component_version_invalid',
      'componentVersion',
    ],
  ] as const)(
    'returns structured errors for %s',
    (_case, property, value, code, pathSuffix) => {
      const document = createBuilderFixture()
      const hero = homeNodes(document).hero as unknown as Record<
        string,
        unknown
      >
      if (value === undefined) delete hero[property]
      else hero[property] = value

      expectError(
        document,
        code,
        `pages[0].root.children.default[0].children.default[0].children.default[0].${pathSuffix}`,
      )
    },
  )

  it.each(['toString', 'constructor', '__proto__'])(
    'treats an own prototype-like %s child slot as unknown',
    (slotName) => {
      const document = createBuilderFixture()
      const container = homeNodes(document).container
      container.children = JSON.parse(
        `{"default":[],"${slotName}":[]}`,
      ) as BuilderNode['children']

      expectError(
        document,
        'slot_unknown',
        `pages[0].root.children.default[0].children.default[0].children.${slotName}`,
      )
    },
  )

  it('validates a 6000-node layout tree without overflowing the call stack', () => {
    const document = createBuilderFixture()
    const { container, hero } = homeNodes(document)
    let parent = container

    for (let index = 0; index < 6000; index += 1) {
      const componentType =
        index % 2 === 0 ? 'layout.stack' : 'layout.container'
      const kind = index % 2 === 0 ? 'stack' : 'container'
      const child = cloneNode(parent, `deep-layout-${index}`)
      child.componentType = componentType
      child.kind = kind
      child.props = {}
      child.children = { default: [] }
      parent.children.default = [child]
      parent = child
    }
    parent.children.default = [cloneNode(hero, 'deep-hero')]

    expect(validate(document)).toEqual([])
  })

  it('reports unknown slots and still traverses their children', () => {
    const document = createBuilderFixture()
    const { container, hero } = homeNodes(document)
    container.children.default = []
    const duplicateHero = cloneNode(hero, container.id)
    container.children.sidebar = [duplicateHero]

    expectError(
      document,
      'slot_unknown',
      'pages[0].root.children.default[0].children.default[0].children.sidebar',
    )
    expectError(
      document,
      'node_id_duplicate',
      'pages[0].root.children.default[0].children.default[0].children.sidebar[0].id',
    )
  })

  it('uses canonical slot order while keeping each unknown-slot error with its subtree', () => {
    const document = createBuilderFixture()
    const { root, hero } = homeNodes(document)
    const invalidHero = cloneNode(hero, '')
    root.children = {
      zeta: [null as unknown as BuilderNode],
      default: [],
      alpha: [invalidHero],
    }

    expect(validate(document)).toEqual([
      {
        code: 'slot_min_violation',
        path: 'pages[0].root.children.default',
        message: 'Slot default requires at least 1 child nodes; received 0.',
      },
      {
        code: 'slot_unknown',
        path: 'pages[0].root.children.alpha',
        message: 'Slot alpha is not declared by layout.page-root@1.',
      },
      {
        code: 'node_id_invalid',
        path: 'pages[0].root.children.alpha[0].id',
        message: 'Node ID must be a non-empty string.',
      },
      {
        code: 'slot_unknown',
        path: 'pages[0].root.children.zeta',
        message: 'Slot zeta is not declared by layout.page-root@1.',
      },
      {
        code: 'node_invalid',
        path: 'pages[0].root.children.zeta[0]',
        message: 'Builder node must be an object.',
      },
    ])
  })

  it('enforces minimum and maximum slot sizes', () => {
    const belowMinimum = createBuilderFixture()
    belowMinimum.pages[0]!.root.children.default = []
    expectError(
      belowMinimum,
      'slot_min_violation',
      'pages[0].root.children.default',
    )

    const aboveMaximum = createBuilderFixture()
    const { root, section } = homeNodes(aboveMaximum)
    root.children.default!.push(cloneNode(section, 'second-section'))
    expectError(
      aboveMaximum,
      'slot_max_violation',
      'pages[0].root.children.default',
    )
  })

  it('rejects illegal parent-child placement', () => {
    const document = createBuilderFixture()
    const { section, hero } = homeNodes(document)
    section.children.default = [cloneNode(hero, 'misplaced-hero')]

    expectError(
      document,
      'placement_invalid',
      'pages[0].root.children.default[0].children.default[0]',
    )
  })

  it('uses the child exact-version contract for placement validation', () => {
    const versionedRegistry = new ComponentRegistry()
    const fixtureRegistry = createFixtureRegistry()
    for (const effect of fixtureRegistry.listEffects()) versionedRegistry.registerEffect(effect)
    for (const descriptor of fixtureRegistry.list()) {
      versionedRegistry.register(
        descriptor.type === 'content.hero'
          ? { ...descriptor, allowedParents: [] }
          : descriptor,
      )
    }
    versionedRegistry.register({
      ...createFixtureRegistry().get('content.hero', 1)!,
      version: 2,
      allowedParents: ['layout.container'],
    })
    versionedRegistry.validateConfiguration()

    const errors = validateBuilderDocument(
      createBuilderFixture(),
      versionedRegistry,
    )

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'placement_invalid',
          path: 'pages[0].root.children.default[0].children.default[0].children.default[0]',
        }),
      ]),
    )
  })

  it('reports unsupported schema versions as validation data', () => {
    const document = createBuilderFixture()
    ;(document as { schemaVersion: number }).schemaVersion = 3

    expectError(document, 'schema_version_unsupported', 'schemaVersion')
  })
})
