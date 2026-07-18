import { describe, expect, it } from 'vitest'

import { cloneBuilderValue, findBuilderNode } from './commands'
import { createBuilderFixture } from './fixtures'
import {
  BuilderMigrationRegistry,
  CURRENT_SCHEMA_VERSION,
  migrateBuilderDocument,
  registerBuilderMigration,
  runBuilderMigrations,
} from './migrations'
import { createFixtureRegistry } from './registry'
import type { BuilderDocument, BuilderNode } from './types'

const components = createFixtureRegistry()

function createNode(
  id: string,
  componentType: 'layout.container' | 'layout.stack',
): BuilderNode {
  return {
    id,
    kind: componentType === 'layout.container' ? 'container' : 'stack',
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

function createDeepDocument(depth = 6000): BuilderDocument {
  const document = createBuilderFixture()
  const container = findBuilderNode(document, 'home-hero-container')!
  const hero = findBuilderNode(document, 'hero-main')!
  let parent = container
  for (let index = 0; index < depth; index += 1) {
    const componentType = index % 2 === 0 ? 'layout.stack' : 'layout.container'
    const child = createNode(`deep-${index}`, componentType)
    parent.children.default = [child]
    parent = child
  }
  parent.children.default = [hero]
  return document
}

describe('BuilderMigrationRegistry', () => {
  it('rejects registrations that are not exactly one contiguous step', () => {
    const migrations = new BuilderMigrationRegistry()

    expect(() =>
      registerBuilderMigration(1, 3, (value) => value, migrations),
    ).toThrow(/contiguous/i)
    expect(() =>
      registerBuilderMigration(1, 1, (value) => value, migrations),
    ).toThrow(/contiguous/i)
    expect(() =>
      registerBuilderMigration(1.5, 2.5, (value) => value, migrations),
    ).toThrow(/positive safe integers/i)
  })

  it('rejects duplicate source-version registrations without replacing the first step', () => {
    const migrations = new BuilderMigrationRegistry()
    registerBuilderMigration(
      1,
      2,
      (value) => ({ ...(value as object), schemaVersion: 2, marker: 'first' }),
      migrations,
    )

    expect(() =>
      registerBuilderMigration(
        1,
        2,
        (value) => ({
          ...(value as object),
          schemaVersion: 2,
          marker: 'second',
        }),
        migrations,
      ),
    ).toThrow(/duplicate/i)

    expect(
      runBuilderMigrations({ schemaVersion: 1 }, 2, migrations),
    ).toMatchObject({
      schemaVersion: 2,
      marker: 'first',
    })
  })

  it('does not expose mutable registered-step storage through lookup', () => {
    const migrations = new BuilderMigrationRegistry()
    registerBuilderMigration(
      1,
      2,
      (value) => ({ ...(value as object), schemaVersion: 2, marker: 'first' }),
      migrations,
    )

    const exposed = migrations.get(1) as unknown as Record<string, unknown>
    expect(Object.isFrozen(exposed)).toBe(true)
    expect(() => {
      exposed.to = 99
    }).toThrow(TypeError)

    expect(
      runBuilderMigrations({ schemaVersion: 1 }, 2, migrations),
    ).toMatchObject({
      schemaVersion: 2,
      marker: 'first',
    })
  })

  it('rejects a missing intermediate step', () => {
    const migrations = new BuilderMigrationRegistry()
    registerBuilderMigration(
      2,
      3,
      (value) => ({ ...(value as object), schemaVersion: 3 }),
      migrations,
    )

    expect(() =>
      runBuilderMigrations({ schemaVersion: 1 }, 3, migrations),
    ).toThrow(/missing migration.*1.*2/i)
  })

  it.each([
    ['does not advance', 1],
    ['advances to the wrong version', 3],
    ['removes the version', undefined],
  ])('rejects a migration that %s', (_case, nextVersion) => {
    const migrations = new BuilderMigrationRegistry()
    registerBuilderMigration(
      1,
      2,
      (value) => {
        const output = { ...(value as object) } as Record<string, unknown>
        if (nextVersion === undefined) delete output.schemaVersion
        else output.schemaVersion = nextVersion
        return output
      },
      migrations,
    )

    expect(() =>
      runBuilderMigrations({ schemaVersion: 1 }, 2, migrations),
    ).toThrow(/expected schema version 2/i)
  })

  it('rejects inherited and accessor schema versions returned by migrations without invoking getters', () => {
    const inherited = new BuilderMigrationRegistry()
    registerBuilderMigration(
      1,
      2,
      () => Object.create({ schemaVersion: 2 }) as object,
      inherited,
    )
    expect(() =>
      runBuilderMigrations({ schemaVersion: 1 }, 2, inherited),
    ).toThrow(/expected schema version 2/i)

    let getterCalls = 0
    const accessor = new BuilderMigrationRegistry()
    registerBuilderMigration(
      1,
      2,
      () =>
        Object.defineProperty({}, 'schemaVersion', {
          enumerable: true,
          get() {
            getterCalls += 1
            return 2
          },
        }),
      accessor,
    )
    expect(() =>
      runBuilderMigrations({ schemaVersion: 1 }, 2, accessor),
    ).toThrow(/expected schema version 2/i)
    expect(getterCalls).toBe(0)
  })

  it('executes multiple migrations in order using an isolated registry', () => {
    const migrations = new BuilderMigrationRegistry()
    const order: number[] = []
    registerBuilderMigration(
      1,
      2,
      (value) => {
        order.push(1)
        return { ...(value as object), schemaVersion: 2, first: true }
      },
      migrations,
    )
    registerBuilderMigration(
      2,
      3,
      (value) => {
        order.push(2)
        return { ...(value as object), schemaVersion: 3, second: true }
      },
      migrations,
    )

    expect(runBuilderMigrations({ schemaVersion: 1 }, 3, migrations)).toEqual({
      schemaVersion: 3,
      first: true,
      second: true,
    })
    expect(order).toEqual([1, 2])
  })

  it('owns both migration input and output and does not mutate registry state on failure', () => {
    const migrations = new BuilderMigrationRegistry()
    const external = { theme: 'mint' }
    const input = { schemaVersion: 1, nested: { original: true } }
    const snapshot = cloneBuilderValue(input)
    registerBuilderMigration(
      1,
      2,
      (value) => {
        const draft = value as typeof input & Record<string, unknown>
        draft.nested.original = false
        return { ...draft, schemaVersion: 2, external }
      },
      migrations,
    )

    const output = runBuilderMigrations(input, 2, migrations) as Record<
      string,
      unknown
    >
    external.theme = 'changed'
    expect(input).toEqual(snapshot)
    expect(output.external).toEqual({ theme: 'mint' })

    const failing = new BuilderMigrationRegistry()
    registerBuilderMigration(
      1,
      2,
      (value) => {
        const draft = value as typeof input
        draft.nested.original = false
        throw new Error('migration failed')
      },
      failing,
    )
    expect(() => runBuilderMigrations(input, 2, failing)).toThrow(
      /migration failed/i,
    )
    expect(input).toEqual(snapshot)
    expect(() =>
      registerBuilderMigration(1, 2, (value) => value, failing),
    ).toThrow(/duplicate/i)
  })
})

describe('migrateBuilderDocument', () => {
  it.each([
    [
      'bad revision',
      (value: any) => {
        value.revision = 'bad'
      },
    ],
    [
      'null global settings',
      (value: any) => {
        value.globalSettings = null
      },
    ],
    [
      'missing required field',
      (value: any) => {
        delete value.assetIds
      },
    ],
    [
      'invalid responsive value',
      (value: any) => {
        value.pages[0].root.visibility.tablet = undefined
      },
    ],
    [
      'unknown nested field',
      (value: any) => {
        value.pages[0].seo.extra = true
      },
    ],
    [
      'undefined persisted data',
      (value: any) => {
        value.dataSources.bad = undefined
      },
    ],
  ])(
    'rejects invalid current-version persisted payload: %s',
    (_label, mutate) => {
      const input: any = createBuilderFixture()
      mutate(input)
      expect(() => migrateBuilderDocument(input, components)).toThrow(
        /document.*invalid/i,
      )
    },
  )
  it('returns a validated, independently owned clone for the current version', () => {
    const input = createBuilderFixture()
    const output = migrateBuilderDocument(input, components)

    expect(CURRENT_SCHEMA_VERSION).toBe(2)
    expect(output).toEqual(input)
    expect(output).not.toBe(input)
    expect(output.pages).not.toBe(input.pages)
    expect(output.pages[0]!.root).not.toBe(input.pages[0]!.root)

    output.globalSettings.typography.body = 'Changed'
    expect(input.globalSettings.typography.body).toBe('Inter')
  })

  it('rejects future versions', () => {
    expect(() =>
      migrateBuilderDocument({ schemaVersion: 99 }, components),
    ).toThrow(/unsupported.*99/i)
  })

  it.each([
    ['string', '1'],
    ['fraction', 1.5],
    ['zero', 0],
    ['negative', -1],
    ['missing', undefined],
  ])('rejects a %s schemaVersion', (_case, schemaVersion) => {
    const input: Record<string, unknown> = { schemaVersion }
    if (schemaVersion === undefined) delete input.schemaVersion

    expect(() => migrateBuilderDocument(input, components)).toThrow(
      /schemaVersion.*positive safe integer/i,
    )
  })

  it('rejects inherited and accessor input schema versions without invoking getters', () => {
    const inherited = Object.create({ schemaVersion: 1 }) as object
    expect(() => migrateBuilderDocument(inherited, components)).toThrow(
      /schemaVersion.*own data property/i,
    )

    let getterCalls = 0
    const accessor = Object.defineProperty({}, 'schemaVersion', {
      enumerable: true,
      get() {
        getterCalls += 1
        return 1
      },
    })
    expect(() => migrateBuilderDocument(accessor, components)).toThrow(
      /schemaVersion.*own data property/i,
    )
    expect(getterCalls).toBe(0)
  })

  it('rejects an invalid final migration result', () => {
    const invalid = createBuilderFixture()
    invalid.pages = []

    expect(() => migrateBuilderDocument(invalid, components)).toThrow(
      /invalid.*home_page_required/i,
    )
  })

  it('validates and clones a 6000-level document without recursion overflow', () => {
    const input = createDeepDocument()

    const output = migrateBuilderDocument(input, components)

    expect(findBuilderNode(output, 'deep-5999')).toBeDefined()
    expect(output === input).toBe(false)
  })
})
