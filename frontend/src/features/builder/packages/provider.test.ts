import { h } from 'vue'
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'

import {
  ComponentRegistry,
  type ComponentDescriptor,
} from '../core/registry'
import {
  MAX_INSPECTOR_FIELDS,
  MAX_INSPECTOR_HELPER_LENGTH,
  MAX_INSPECTOR_IDENTIFIER_LENGTH,
  MAX_INSPECTOR_LABEL_LENGTH,
  MAX_SELECT_OPTIONS,
  MAX_TEXT_FIELD_LENGTH,
  createTemplatePackageFactory,
  TemplatePackageProvider,
} from './provider'
import { createTestTemplatePackage } from './testPackage'
import { createDefaultBuilderPackageProvider } from './defaultProvider'
import type {
  EditorComponentDescriptor,
  TemplatePackage,
  TemplatePackageFactory,
} from './types'

function createPackage(
  mutate: (templatePackage: TemplatePackage) => void = () => undefined,
): TemplatePackageFactory {
  return () => {
    const templatePackage = createTestTemplatePackage()
    mutate(templatePackage)
    return templatePackage
  }
}

function descriptor(type: string, version = 1): EditorComponentDescriptor {
  return {
    type,
    version,
    nodeKind: 'component',
    allowedParents: [],
    slots: {},
    defaultProps: {},
    propertySchemas: {},
    allowedEffects: [],
    accessibility: { label: type, requiresAltText: false, keyboardOperable: false },
    performanceTier: 1,
    displayName: type,
    category: 'content',
    inspector: [],
    preview: async () => ({ name: `${type}-preview` }),
  }
}

function registerEditorCore(
  registry: ComponentRegistry,
  editor: EditorComponentDescriptor,
): void {
  const core: ComponentDescriptor = {
    type: editor.type,
    version: editor.version,
    nodeKind: editor.nodeKind,
    allowedParents: editor.allowedParents,
    slots: editor.slots,
    defaultProps: editor.defaultProps,
    propertySchemas: editor.propertySchemas,
    allowedEffects: editor.allowedEffects,
    accessibility: editor.accessibility,
    performanceTier: editor.performanceTier,
  }
  registry.register(core)
}

function cyclicDefaultProps(): Record<string, unknown> {
  const value: Record<string, unknown> = {}
  value.self = value
  return value
}

function accessorDefaultProps(onAccess: () => void): Record<string, unknown> {
  const value: Record<string, unknown> = {}
  Object.defineProperty(value, 'heading', {
    enumerable: true,
    get: () => {
      onAccess()
      return 'Unsafe'
    },
  })
  return value
}

function deepDefaultProps(depth: number): Record<string, unknown> {
  const root: Record<string, unknown> = {}
  let cursor = root
  for (let index = 0; index < depth; index += 1) {
    const child: Record<string, unknown> = {}
    cursor.child = child
    cursor = child
  }
  cursor.value = 'leaf'
  return root
}

function nullPrototypeDefaultProps(value: unknown): Record<string, unknown> {
  const root = Object.create(null) as Record<string, unknown>
  root.value = value
  return root
}

function createValuePackage(
  registeredDefaultProps: Record<string, unknown>,
  editorDefaultProps: Record<string, unknown>,
): TemplatePackageFactory {
  return () => {
    const value = registeredDefaultProps.value
    const valueSchema =
      typeof value === 'number'
        ? { kind: 'number' as const, min: -Number.MAX_VALUE, max: Number.MAX_VALUE }
        : typeof value === 'boolean'
          ? { kind: 'boolean' as const }
          : { kind: 'text' as const, required: false, maxLength: 1_000 }
    const components = new ComponentRegistry()
    registerEditorCore(components, {
      ...descriptor('content.value'),
      defaultProps: registeredDefaultProps,
      propertySchemas: { value: valueSchema },
    })
    components.validateConfiguration()

    const protocol = createTestTemplatePackage()
    return {
      id: 'value-package',
      version: '1.0.0',
      components,
      editorComponents: new Map([
        [
          'content.value',
          {
            ...descriptor('content.value'),
            defaultProps: editorDefaultProps,
            propertySchemas: { value: valueSchema },
          },
        ],
      ]),
      themeIds: ['default'],
      catalog: { ...protocol.catalog, effects: [] },
      runtime: protocol.runtime,
    }
  }
}

describe('TemplatePackageProvider', () => {
  it('keeps package-specific effect identifiers out of builder core fixtures', () => {
    const packageEffectIds = [
      'scroll-reveal', 'magnetic-pointer', 'spotlight-surface', 'kinetic-heading',
      'depth-tilt', 'particle-field', 'shader-gradient', 'image-distortion',
      'project-orbit', 'terminal-sequence',
    ]
    const coreRoot = resolve(process.cwd(), 'src/features/builder/core')
    const sourceFiles: string[] = []
    const collect = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) collect(path)
        else if (['.ts', '.vue'].includes(extname(entry.name))) sourceFiles.push(path)
      }
    }
    collect(coreRoot)

    for (const sourceFile of sourceFiles) {
      const source = readFileSync(sourceFile, 'utf8')
      for (const effectId of packageEffectIds) {
        expect(source, `${sourceFile} owns package effect ${effectId}`).not.toContain(effectId)
      }
    }
  })

  it('exposes the acceptance package only in development with an explicit opt-in', () => {
    expect(() => createDefaultBuilderPackageProvider({ development: false, acceptancePackageEnabled: true })
      .require('test-package', '1.0.0')).toThrow(/Unsupported template package/)
    expect(() => createDefaultBuilderPackageProvider({ development: true, acceptancePackageEnabled: false })
      .require('test-package', '1.0.0')).toThrow(/Unsupported template package/)
    const enabled = createDefaultBuilderPackageProvider({
      development: true,
      acceptancePackageEnabled: true,
    })
    expect(enabled.require('test-package', '1.0.0').id).toBe('test-package')
    expect(enabled.require('test-package', '1.0.0')).not.toBe(enabled.require('test-package', '1.0.0'))
  })

  it('returns independent package registries and rejects unknown IDs', () => {
    const provider = new TemplatePackageProvider([createTestTemplatePackage])
    const first = provider.require('test-package', '1.0.0')
    const second = provider.require('test-package', '1.0.0')

    expect(first).not.toBe(second)
    expect(first.components).not.toBe(second.components)
    expect(() => provider.require('personal-site', '1.0.0')).toThrow(
      'Unsupported template package personal-site',
    )
  })

  it('rejects malformed descriptors across the complete package catalog protocol', () => {
    const malformed = [
      (templatePackage: TemplatePackage) => { templatePackage.catalog.output.routes = ['/drift'] },
      (templatePackage: TemplatePackage) => { templatePackage.catalog.assets = [{ id: 'Bad ID', path: '', kind: '' }] },
      (templatePackage: TemplatePackage) => { templatePackage.catalog.presets = [{ id: 'preset', name: '', content: {} }] },
      (templatePackage: TemplatePackage) => { templatePackage.catalog.migrations = [{ id: 'migration', from: 2, to: 1 }] },
      (templatePackage: TemplatePackage) => { templatePackage.catalog.presets = [{ id: 'preset', name: 'Preset', content: { invalid: new Date() } as never }] },
      (templatePackage: TemplatePackage) => { Object.defineProperty(templatePackage.catalog.output, 'unknown', { value: true, enumerable: true }) },
    ]
    for (const mutate of malformed) {
      const templatePackage = createTestTemplatePackage()
      mutate(templatePackage)
      expect(() => new TemplatePackageProvider([() => templatePackage])).toThrow(/Invalid catalog/)
    }
  })

  it('rejects accessor catalogs and runtime objects with extra mutable state', () => {
    const accessor = createTestTemplatePackage()
    Object.defineProperty(accessor.catalog, 'pages', { get: () => [], enumerable: true })
    expect(() => new TemplatePackageProvider([() => accessor])).toThrow(/Invalid catalog/)
    const stateful = createTestTemplatePackage()
    ;(stateful.runtime.effects as unknown as Record<string, unknown>).cache = new Map()
    expect(() => new TemplatePackageProvider([() => stateful])).toThrow(/Invalid runtime/)
  })

  it('accepts an existing dotted component type in compatibleComponents', () => {
    expect(() => new TemplatePackageProvider([createTestTemplatePackage])).not.toThrow()
  })

  it.each([
    ['missing component', (value: TemplatePackage) => { value.catalog.effects[0]!.compatibleComponents = ['content.missing'] }, /catalog descriptor/i],
    ['duplicate compatible component', (value: TemplatePackage) => { value.catalog.effects[0]!.compatibleComponents = ['content.hero', 'content.hero'] }, /catalog descriptor/i],
    ['self conflict', (value: TemplatePackage) => { value.catalog.effects[0]!.conflicts = ['scroll-reveal'] }, /catalog descriptor/i],
    ['duplicate conflict', (value: TemplatePackage) => { value.catalog.effects[1]!.conflicts = ['shader-gradient', 'shader-gradient'] }, /catalog descriptor/i],
    ['component-to-effect mismatch', (value: TemplatePackage) => { value.catalog.effects[0]!.compatibleComponents = [] }, /compatibility mismatch/i],
    ['effect-to-component mismatch', (value: TemplatePackage) => { value.catalog.effects[0]!.compatibleComponents = ['content.hero', 'layout.container'] }, /compatibility mismatch/i],
  ] as const)('rejects %s cross-reference metadata', (_name, mutate, error) => {
    expect(() => new TemplatePackageProvider([createPackage(mutate)])).toThrow(error)
  })

  it('creates opaque runtime functions and closure state independently for every require', () => {
    const opaque = Symbol('opaque-runtime-state')
    const provider = new TemplatePackageProvider([() => {
      const templatePackage = createTestTemplatePackage()
      let applyCalls = 0
      const apply = ((root: HTMLElement, themeId: string) => {
        applyCalls += 1
        root.dataset.runtimeCalls = String(applyCalls)
        root.dataset.theme = themeId
        return { dispose: () => undefined }
      }) as TemplatePackage['runtime']['themes']['apply'] & Record<PropertyKey, unknown>
      Object.defineProperty(apply, 'hiddenState', { value: { owner: 'factory-call' }, writable: true })
      apply[opaque] = { owner: 'factory-call' }
      templatePackage.runtime.themes.apply = apply
      return templatePackage
    }])

    const first = provider.require('test-package', '1.0.0')
    const second = provider.require('test-package', '1.0.0')
    const firstRoot = { dataset: {} } as unknown as HTMLElement
    const secondRoot = { dataset: {} } as unknown as HTMLElement
    first.runtime.themes.apply(firstRoot, 'default')
    first.runtime.themes.apply(firstRoot, 'default')
    second.runtime.themes.apply(secondRoot, 'default')
    expect(firstRoot.dataset.runtimeCalls).toBe('2')
    expect(secondRoot.dataset.runtimeCalls).toBe('1')
    expect(first.runtime.themes.apply).not.toBe(second.runtime.themes.apply)
    expect((first.runtime.themes.apply as unknown as Record<PropertyKey, unknown>).hiddenState)
      .not.toBe((second.runtime.themes.apply as unknown as Record<PropertyKey, unknown>).hiddenState)
    expect((first.runtime.themes.apply as unknown as Record<PropertyKey, unknown>)[opaque])
      .not.toBe((second.runtime.themes.apply as unknown as Record<PropertyKey, unknown>)[opaque])
  })

  it('fails closed when a package factory reuses runtime capabilities', () => {
    const sharedRuntime = createTestTemplatePackage().runtime
    const provider = new TemplatePackageProvider([() => ({
      ...createTestTemplatePackage(),
      runtime: sharedRuntime,
    })])
    expect(() => provider.require('test-package', '1.0.0')).toThrow(/reused a runtime capability/)
  })

  it('rejects duplicate and invalid package IDs', () => {
    const first = createTestTemplatePackage()

    expect(
      () =>
        new TemplatePackageProvider([() => first, createTestTemplatePackage]),
    ).toThrow('Duplicate template package ID test-package')
    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.id = 'Test Package'
          }),
        ]),
    ).toThrow('Invalid template package ID Test Package')
  })

  it.each([
    'v1.2.3',
    '1.2',
    '1.02.3',
    '1.2.03',
    '1.2.3-01',
    '1.2.3-alpha..1',
    '1.2.3+build!',
  ])('rejects invalid semantic version %s', (version) => {
    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.version = version
          }),
        ]),
    ).toThrow(`Invalid semantic version ${version} for package test-package`)
  })

  it.each([
    '0.0.0',
    '1.2.3-alpha',
    '1.2.3-alpha.1+build.7',
    '10.20.30+sha.abcdef',
  ])('accepts semantic version %s', (version) => {
    const provider = new TemplatePackageProvider([
      createPackage((templatePackage) => {
        templatePackage.version = version
      }),
    ])

    expect(provider.require('test-package', version).version).toBe(version)
  })

  it('requires every registry component to have an agreeing editor descriptor', () => {
    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.delete('content.hero')
          }),
        ]),
    ).toThrow(
      'Package test-package is missing editor descriptor for content.hero@1',
    )

    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.get('content.hero')!.version = 2
          }),
        ]),
    ).toThrow(
      'Package test-package editor descriptor content.hero@2 does not match registry content.hero@1',
    )
  })

  it('accepts JSON object key reordering but rejects different JSON values', () => {
    const accepted = createPackage((templatePackage) => {
      templatePackage.editorComponents.get('content.hero')!.defaultProps = {
        heading: 'Build a memorable personal presence',
        eyebrow: 'Personal site',
        tone: 'calm',
      }
    })
    expect(
      new TemplatePackageProvider([accepted])
        .require('test-package', '1.0.0')
        .components.get('content.hero', 1)?.defaultProps,
    ).toEqual({
      eyebrow: 'Personal site',
      heading: 'Build a memorable personal presence',
      tone: 'calm',
    })

    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.get(
              'content.hero',
            )!.defaultProps.heading = 'Different'
          }),
        ]),
    ).toThrow(
      'Package test-package editor descriptor content.hero@1 does not match registry content.hero@1',
    )
  })

  it('distinguishes negative zero from positive zero during agreement', () => {
    expect(
      () =>
        new TemplatePackageProvider([
          createValuePackage({ value: -0 }, { value: 0 }),
        ]),
    ).toThrow(
      'Package value-package editor descriptor content.value@1 does not match registry content.value@1',
    )
  })

  it('normalizes null-prototype and ordinary objects before agreement', () => {
    const provider = new TemplatePackageProvider([
      createValuePackage(nullPrototypeDefaultProps('same'), { value: 'same' }),
    ])
    const templatePackage = provider.require('value-package', '1.0.0')

    expect(Object.getPrototypeOf(
      templatePackage.components.get('content.value', 1)!.defaultProps,
    )).toBeNull()
    expect(Object.getPrototypeOf(
      templatePackage.editorComponents.get('content.value')!.defaultProps,
    )).toBeNull()
  })

  it('accepts and preserves matching negative zero and null prototypes', () => {
    const provider = new TemplatePackageProvider([
      createValuePackage(
        nullPrototypeDefaultProps(-0),
        nullPrototypeDefaultProps(-0),
      ),
    ])

    const first = provider.require('value-package', '1.0.0')
    const second = provider.require('value-package', '1.0.0')
    const firstProps = first.components.get('content.value', 1)!.defaultProps
    const secondEditorProps = second.editorComponents.get(
      'content.value',
    )!.defaultProps

    expect(Object.getPrototypeOf(firstProps)).toBeNull()
    expect(Object.getPrototypeOf(secondEditorProps)).toBeNull()
    expect(Object.is(firstProps.value, -0)).toBe(true)
    expect(Object.is(secondEditorProps.value, -0)).toBe(true)
    expect(firstProps).not.toBe(secondEditorProps)
  })

  it('treats allowed parents and slot accepts as unordered sets', () => {
    const templatePackage = createPackage((source) => {
      source.editorComponents.get('layout.slot')!.allowedParents.reverse()
      source.editorComponents.get(
        'layout.section',
      )!.slots.default!.accepts.reverse()
    })

    expect(
      () => new TemplatePackageProvider([templatePackage]),
    ).not.toThrow()
  })

  it.each([
    [
      'allowed parent',
      descriptor('content.card', 1),
      (candidate: EditorComponentDescriptor) => {
        candidate.allowedParents = ['layout.root', 'layout.root']
      },
      'Duplicate allowed parent layout.root for content.card@1',
    ],
    [
      'accepted type',
      descriptor('layout.container', 1),
      (candidate: EditorComponentDescriptor) => {
        candidate.slots = {
          default: {
            accepts: ['content.card', 'content.card'],
            min: 0,
          },
        }
      },
      'Duplicate accepted type content.card for layout.container@1 slot default',
    ],
  ])('rejects a duplicate %s during registry registration', (
    _case,
    candidate,
    mutate,
    message,
  ) => {
    mutate(candidate)
    const registry = new ComponentRegistry()

    expect(() => registerEditorCore(registry, candidate)).toThrow(message)
  })

  it.each([
    ['Map', () => ({ value: new Map([['key', 'value']]) })],
    ['Set', () => ({ value: new Set(['value']) })],
    ['Date', () => ({ value: new Date('2026-07-15T00:00:00.000Z') })],
    ['sparse array', () => ({ value: new Array(2) })],
    ['cycle', cyclicDefaultProps],
    [
      'non-plain object',
      () => ({ value: new (class NonPlainValue {})() }),
    ],
  ])('rejects %s in registry defaultProps with a stable error', (
    _case,
    createDefaultProps,
  ) => {
    const registry = new ComponentRegistry()

    let thrown: unknown
    try {
      registerEditorCore(registry, {
        ...descriptor('content.invalid'),
        defaultProps: createDefaultProps(),
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).not.toBeInstanceOf(RangeError)
    expect((thrown as Error).message).toContain(
      'Invalid defaultProps for content.invalid@1',
    )
  })

  it('rejects accessor defaultProps without invoking the accessor', () => {
    let accessed = false
    const registry = new ComponentRegistry()

    expect(() =>
      registerEditorCore(registry, {
        ...descriptor('content.invalid'),
        defaultProps: accessorDefaultProps(() => {
          accessed = true
        }),
      }),
    ).toThrow('Invalid defaultProps for content.invalid@1')
    expect(accessed).toBe(false)
  })

  it.each([
    ['Map', () => ({ value: new Map([['key', 'value']]) })],
    ['Date', () => ({ value: new Date('2026-07-15T00:00:00.000Z') })],
    ['Set', () => ({ value: new Set(['value']) })],
    ['sparse array', () => ({ value: new Array(2) })],
    ['cycle', cyclicDefaultProps],
    [
      'non-plain object',
      () => ({ value: new (class NonPlainValue {})() }),
    ],
  ])('rejects %s in editor descriptor defaultProps', (
    _case,
    createDefaultProps,
  ) => {
    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.get(
              'content.hero',
            )!.defaultProps = createDefaultProps()
          }),
        ]),
    ).toThrow(/Invalid editor descriptor for package test-package: Invalid defaultProps for content\.hero@1/)
  })

  it('rejects editor accessor defaultProps without invoking the accessor', () => {
    let accessed = false

    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.get(
              'content.hero',
            )!.defaultProps = accessorDefaultProps(() => {
              accessed = true
            })
          }),
        ]),
    ).toThrow(/Invalid editor descriptor for package test-package/)
    expect(accessed).toBe(false)
  })

  it('rejects structured defaults that have no supported property schema', () => {
    const components = new ComponentRegistry()
    const registered = {
      ...descriptor('content.deep'),
      defaultProps: deepDefaultProps(5_000),
    }
    expect(() => registerEditorCore(components, registered)).toThrow(
      /Default property child is not declared/,
    )
  })

  it('rejects editor descriptors absent from the registry and multiple versions of one type', () => {
    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.set(
              'content.missing',
              descriptor('content.missing'),
            )
          }),
        ]),
    ).toThrow(
      'Package test-package editor descriptor content.missing@1 is absent from the registry',
    )

    expect(() => {
      const components = new ComponentRegistry()
      registerEditorCore(components, descriptor('content.card', 1))
      registerEditorCore(components, descriptor('content.card', 2))
      components.validateConfiguration()
      const protocol = createTestTemplatePackage()
      new TemplatePackageProvider([
        () => ({
          id: 'versioned-package',
          version: '1.0.0',
          components,
          editorComponents: new Map([
            ['content.card', descriptor('content.card', 1)],
          ]),
          themeIds: ['default'],
          catalog: protocol.catalog,
          runtime: protocol.runtime,
        }),
      ])
    }).toThrow(
      'Package versioned-package cannot expose multiple versions of component type content.card',
    )
  })

  it('validates inspector field shapes and unique keys', () => {
    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.get('content.hero')!.inspector = [
              {
                kind: 'number',
                key: 'columns',
                label: 'Columns',
                min: 4,
                max: 2,
                step: 0,
                group: 'layout',
                capability: 'layout',
                target: { type: 'UpdateProps', property: 'columns' },
              },
            ]
          }),
        ]),
    ).toThrow(
      'Invalid inspector field columns for package test-package component content.hero@1: number range or step is invalid',
    )

    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.get('content.hero')!.inspector = [
              {
                kind: 'select',
                key: 'tone',
                label: 'Tone',
                options: [
                  { label: 'Quiet', value: 'quiet' },
                  { label: 'Also quiet', value: 'quiet' },
                ],
                group: 'content',
                capability: 'content',
                target: { type: 'UpdateProps', property: 'tone' },
              },
            ]
          }),
        ]),
    ).toThrow(
      'Invalid inspector field tone for package test-package component content.hero@1: select option values must be unique',
    )

    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.editorComponents.get('content.hero')!.inspector = [
              {
                kind: 'boolean',
                key: 'featured',
                label: 'Featured',
                group: 'accessibility',
                capability: 'content',
                target: { type: 'UpdateVisibility' },
              },
              {
                kind: 'text',
                key: 'featured',
                label: 'Featured label',
                required: false,
                maxLength: 20,
                group: 'content',
                capability: 'content',
                target: { type: 'UpdateProps', property: 'featured' },
              },
            ]
          }),
        ]),
    ).toThrow(
      'Duplicate inspector field key featured for package test-package component content.hero@1',
    )
  })

  it('enforces documented inspector metadata budgets before allocating clones', () => {
    const validField = createTestTemplatePackage().editorComponents.get('content.hero')!.inspector[0]!
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      value.editorComponents.get('content.hero')!.inspector = new Array(MAX_INSPECTOR_FIELDS + 1).fill(validField)
    })])).toThrow(/inspector.*limit/)

    expect(() => new TemplatePackageProvider([createPackage((value) => {
      const field = value.editorComponents.get('content.hero')!.inspector[1]!
      if (field.kind === 'select') {
        field.options = Array.from({ length: MAX_SELECT_OPTIONS + 1 }, (_, index) => ({
          label: `Option ${index}`,
          value: `option-${index}`,
        }))
      }
    })])).toThrow(/options.*limit/)
  })

  it('accepts inspector budget boundaries and rejects oversized strings', () => {
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      value.editorComponents.get('content.hero')!.inspector = [{
        kind: 'text',
        key: `a${'b'.repeat(MAX_INSPECTOR_IDENTIFIER_LENGTH - 1)}`,
        label: 'L'.repeat(MAX_INSPECTOR_LABEL_LENGTH),
        helperText: 'H'.repeat(MAX_INSPECTOR_HELPER_LENGTH),
        required: false,
        maxLength: MAX_TEXT_FIELD_LENGTH,
        group: 'content',
        capability: 'content',
        target: { type: 'BindDataSource', property: 'heading', sourceId: 'profile' },
      }]
    })])).not.toThrow()

    const cases: Array<[string, (field: Record<string, unknown>) => void]> = [
      ['key', (field) => { field.key = `a${'b'.repeat(MAX_INSPECTOR_IDENTIFIER_LENGTH)}` }],
      ['label', (field) => { field.label = 'L'.repeat(MAX_INSPECTOR_LABEL_LENGTH + 1) }],
      ['helper', (field) => { field.helperText = 'H'.repeat(MAX_INSPECTOR_HELPER_LENGTH + 1) }],
      ['text max length', (field) => { field.maxLength = MAX_TEXT_FIELD_LENGTH + 1 }],
    ]
    for (const [name, mutate] of cases) {
      expect(() => new TemplatePackageProvider([createPackage((value) => {
        const field = value.editorComponents.get('content.hero')!.inspector[0]! as unknown as Record<string, unknown>
        mutate(field)
      })]), name).toThrow()
    }
  })

  it('rejects hostile primitive coercion without invoking user code or leaking values', () => {
    for (const location of ['kind', 'key', 'target'] as const) {
      let coercions = 0
      const hostile = {
        toString() { coercions += 1; throw new Error('SECRET_VALUE') },
        [Symbol.toPrimitive]() { coercions += 1; throw new Error('SECRET_VALUE') },
      }
      let thrown: unknown
      try {
        new TemplatePackageProvider([createPackage((value) => {
          const field = value.editorComponents.get('content.hero')!.inspector[0]! as unknown as Record<string, unknown>
          if (location === 'kind') field.kind = hostile
          else if (location === 'key') field.key = hostile
          else field.target = { type: hostile }
        })])
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(Error)
      expect((thrown as Error).message).not.toContain('SECRET_VALUE')
      expect(coercions).toBe(0)
    }
  })

  it('requires explicit safe inspector metadata and compatible targets', () => {
    expect(
      () => new TemplatePackageProvider([
        createPackage((templatePackage) => {
          templatePackage.editorComponents.get('content.hero')!.inspector = [{
            kind: 'text', key: 'legacy', label: 'Legacy', required: false, maxLength: 20,
          } as never]
        }),
      ]),
    ).toThrow('field.group is required')

    expect(
      () => new TemplatePackageProvider([
        createPackage((templatePackage) => {
          templatePackage.editorComponents.get('content.hero')!.inspector = [{
            kind: 'boolean', key: 'unsafe', label: 'Unsafe', group: 'advanced', capability: 'content',
            target: { type: 'UpdateProps', property: '__proto__' },
          }]
        }),
      ]),
    ).toThrow('target property is invalid')

    expect(
      () => new TemplatePackageProvider([
        createPackage((templatePackage) => {
          templatePackage.editorComponents.get('content.hero')!.inspector = [{
            kind: 'number', key: 'visibility', label: 'Visibility', min: 0, max: 1, step: 1,
            group: 'accessibility', capability: 'content', target: { type: 'UpdateVisibility' },
          } as never]
        }),
      ]),
    ).toThrow('visibility target requires a boolean field')

    expect(
      () => new TemplatePackageProvider([
        createPackage((templatePackage) => {
          templatePackage.editorComponents.get('content.hero')!.inspector = [{
            kind: 'select', key: 'intensity', label: 'Intensity', group: 'motion', capability: 'content',
            options: [{ label: 'Unsupported', value: 'extreme' }],
            target: { type: 'UpdateEffects', effectId: 'reveal', property: 'intensity' },
          }]
        }),
      ]),
    ).toThrow('effect intensity options are invalid')

    expect(
      () => new TemplatePackageProvider([
        createPackage((templatePackage) => {
          const field = templatePackage.editorComponents.get('content.hero')!.inspector[0]!
          ;(field as unknown as Record<string, unknown>).extra = true
        }),
      ]),
    ).toThrow('unknown field extra')
  })

  it('returns independent inspector target metadata', () => {
    const provider = new TemplatePackageProvider([createTestTemplatePackage])
    const first = provider.require('test-package', '1.0.0')
    const second = provider.require('test-package', '1.0.0')
    const firstTarget = first.editorComponents.get('content.hero')!.inspector[0]!.target
    const secondTarget = second.editorComponents.get('content.hero')!.inspector[0]!.target

    expect(firstTarget).not.toBe(secondTarget)
    ;(firstTarget as Extract<typeof firstTarget, { type: 'UpdateProps' }>).property = 'changed'
    expect((secondTarget as Extract<typeof secondTarget, { type: 'UpdateProps' }>).property).toBe('heading')
  })

  it('rejects inspector property targets that drift from the component schema', () => {
    expect(() => new TemplatePackageProvider([
      createPackage((templatePackage) => {
        templatePackage.editorComponents.get('content.hero')!.inspector[0]!.target = {
          type: 'UpdateProps', property: 'missing',
        }
      }),
    ])).toThrow('target property missing is absent from propertySchemas')

    expect(() => new TemplatePackageProvider([
      createPackage((templatePackage) => {
        const field = templatePackage.editorComponents.get('content.hero')!.inspector[0]!
        if (field.kind !== 'text') throw new Error('fixture field must be text')
        field.maxLength = 12
      }),
    ])).toThrow('text field constraints do not match propertySchemas.heading')
  })

  it('rejects inherited inspector fields, targets, and select options', () => {
    const validField = createTestTemplatePackage().editorComponents.get('content.hero')!.inspector[0]!
    const inheritedField = Object.create(validField) as typeof validField
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      value.editorComponents.get('content.hero')!.inspector = [inheritedField]
    })])).toThrow(/plain object/)

    const inheritedTarget = Object.create(validField.target) as typeof validField.target
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      value.editorComponents.get('content.hero')!.inspector[0]!.target = inheritedTarget
    })])).toThrow(/target.*plain object/)

    const inheritedOption = Object.create({ label: 'Inherited', value: 'inherited' })
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      const field = value.editorComponents.get('content.hero')!.inspector[1]!
      if (field.kind === 'select') field.options = [inheritedOption]
    })])).toThrow(/option.*plain object/)
  })

  it('never invokes inspector accessors while rejecting unsafe descriptors', () => {
    let getterCalls = 0
    const accessorField: Record<string, unknown> = {
      key: 'safe-key', label: 'Safe label', group: 'content', capability: 'content',
      target: { type: 'UpdateProps', property: 'heading' }, required: false, maxLength: 20,
    }
    Object.defineProperty(accessorField, 'kind', {
      enumerable: true,
      get() { getterCalls += 1; return 'text' },
    })
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      value.editorComponents.get('content.hero')!.inspector = [accessorField as never]
    })])).toThrow(/data property/)
    expect(getterCalls).toBe(0)

    const targetAccessor = { type: 'UpdateProps' }
    Object.defineProperty(targetAccessor, 'property', {
      enumerable: true,
      get() { getterCalls += 1; return 'heading' },
    })
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      value.editorComponents.get('content.hero')!.inspector[0]!.target = targetAccessor as never
    })])).toThrow(/target.*data property/)
    expect(getterCalls).toBe(0)

    const optionAccessor = { value: 'safe' }
    Object.defineProperty(optionAccessor, 'label', {
      enumerable: true,
      get() { getterCalls += 1; return 'Secret option' },
    })
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      const field = value.editorComponents.get('content.hero')!.inspector[1]!
      if (field.kind === 'select') field.options = [optionAccessor as never]
    })])).toThrow(/option.*data property/)
    expect(getterCalls).toBe(0)
  })

  it.each([
    ['field non-enumerable', 'field', 'label', { enumerable: false, writable: true }],
    ['field non-writable', 'field', 'label', { enumerable: true, writable: false }],
    ['target non-enumerable', 'target', 'property', { enumerable: false, writable: true }],
    ['target non-writable', 'target', 'property', { enumerable: true, writable: false }],
    ['option non-enumerable', 'option', 'label', { enumerable: false, writable: true }],
    ['option non-writable', 'option', 'label', { enumerable: true, writable: false }],
  ] as const)('rejects %s inspector descriptors', (_name, location, property, flags) => {
    expect(() => new TemplatePackageProvider([createPackage((value) => {
      const field = value.editorComponents.get('content.hero')!.inspector[location === 'option' ? 1 : 0]!
      const target = location === 'field'
        ? field as unknown as Record<string, unknown>
        : location === 'target'
          ? field.target as unknown as Record<string, unknown>
          : (field.kind === 'select' ? field.options[0]! : {}) as Record<string, unknown>
      const current = target[property]
      Object.defineProperty(target, property, { ...flags, configurable: true, value: current })
    })])).toThrow(/own enumerable writable data property/)
  })

  it('accepts null-prototype inspector records and returns ordinary independent clones', () => {
    const option = Object.assign(Object.create(null), { label: 'Calm', value: 'calm' })
    const target = Object.assign(Object.create(null), { type: 'UpdateProps', property: 'tone' })
    const field = Object.assign(Object.create(null), {
      kind: 'select', key: 'tone', label: 'Tone', group: 'content', capability: 'content', target, options: [option],
    })
    const provider = new TemplatePackageProvider([createPackage((value) => {
      value.editorComponents.get('content.hero')!.inspector = [field]
    })])
    const output = provider.require('test-package', '1.0.0').editorComponents.get('content.hero')!.inspector[0]!
    expect(Object.getPrototypeOf(output)).toBe(Object.prototype)
    expect(Object.getPrototypeOf(output.target)).toBe(Object.prototype)
    expect(output.kind === 'select' && Object.getPrototypeOf(output.options[0]!)).toBe(Object.prototype)
  })

  it.each(['field', 'target', 'option'] as const)(
    'snapshots a stateful %s proxy exactly once',
    (location) => {
      let ownKeysCalls = 0
      let getterCalls = 0
      const source = location === 'field'
        ? {
            kind: 'text', key: 'heading', label: 'Heading', group: 'content', capability: 'content',
            target: { type: 'UpdateProps', property: 'heading' }, required: true, maxLength: 120,
          }
        : location === 'target'
          ? { type: 'UpdateProps', property: 'heading' }
          : { label: 'Calm', value: 'calm' }
      const proxy = new Proxy(source, {
        ownKeys(target) {
          ownKeysCalls += 1
          return ownKeysCalls === 1 ? Reflect.ownKeys(target) : [...Reflect.ownKeys(target), 'unexpected']
        },
        getOwnPropertyDescriptor(target, property) {
          if (property === 'unexpected') {
            return { configurable: true, enumerable: true, writable: true, value: '__proto__' }
          }
          return Reflect.getOwnPropertyDescriptor(target, property)
        },
        get(target, property, receiver) {
          getterCalls += 1
          return Reflect.get(target, property, receiver)
        },
      })
      const provider = new TemplatePackageProvider([createPackage((value) => {
        const fields = value.editorComponents.get('content.hero')!.inspector
        if (location === 'field') fields[0] = proxy as never
        else if (location === 'target') fields[0]!.target = proxy as never
        else if (fields[1]!.kind === 'select') fields[1]!.options = [proxy as never]
      })])
      const inspector = provider.require('test-package', '1.0.0').editorComponents.get('content.hero')!.inspector
      const output = location === 'field'
        ? inspector[0]
        : location === 'target'
          ? inspector[0]!.target
          : inspector[1]!.kind === 'select' ? inspector[1]!.options[0] : undefined
      expect(output).not.toHaveProperty('unexpected')
      expect(ownKeysCalls).toBe(1)
      expect(getterCalls).toBe(0)
    },
  )

  it('validates theme IDs', () => {
    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.themeIds = []
          }),
        ]),
    ).toThrow('Package test-package must declare at least one theme ID')

    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.themeIds = ['default', 'default']
          }),
        ]),
    ).toThrow('Duplicate theme ID default for package test-package')

    expect(
      () =>
        new TemplatePackageProvider([
          createPackage((templatePackage) => {
            templatePackage.themeIds = ['Dark Theme']
          }),
        ]),
    ).toThrow('Invalid theme ID Dark Theme for package test-package')
  })

  it('snapshots constructor input before callers can mutate it', () => {
    const source = createTestTemplatePackage()
    const provider = new TemplatePackageProvider([
      createTemplatePackageFactory(source, () => createTestTemplatePackage().runtime),
    ])

    source.version = '9.9.9'
    source.themeIds = ['mutated']
    registerEditorCore(source.components, descriptor('content.injected'))
    source.editorComponents.get('content.hero')!.displayName = 'Mutated'
    source.editorComponents.get('content.hero')!.inspector[0]!.label = 'Mutated'
    source.editorComponents.clear()
    source.catalog.pages[0]!.title = 'Mutated'
    ;(source.catalog.themes[0]!.tokens as Record<string, string>).injected = 'Mutated'
    source.runtime.effects.resolve = () => { throw new Error('Mutated runtime') }

    const stored = provider.require('test-package', '1.0.0')
    expect(stored.version).toBe('1.0.0')
    expect(stored.themeIds).toEqual(['default'])
    expect(stored.catalog.pages[0]!.title).toBe('Home')
    expect(stored.catalog.themes[0]!.tokens.injected).toBeUndefined()
    expect(stored.runtime.effects.resolve('content.hero', [], {
      reducedMotion: false, pointer: 'fine', hover: true, performanceTier: 3,
    })).toEqual([])
    expect(stored.components.get('content.injected', 1)).toBeUndefined()
    expect(stored.editorComponents.get('content.hero')!.displayName).toBe(
      'Hero',
    )
    expect(stored.editorComponents.get('content.hero')!.inspector[0]!.label).toBe(
      'Heading',
    )
  })

  it('legacy bridge never reads its source again after capturing the static snapshot', () => {
    const source = createTestTemplatePackage()
    let runtimeFactoryCalls = 0
    const factory = createTemplatePackageFactory(source, () => {
      runtimeFactoryCalls += 1
      return createTestTemplatePackage().runtime
    })
    const provider = new TemplatePackageProvider([factory])
    let getterCalls = 0
    const throwingGetter = () => {
      getterCalls += 1
      throw new Error('legacy source must not be read')
    }
    Object.defineProperty(source, 'version', { configurable: true, enumerable: true, get: throwingGetter })
    Object.defineProperty(source, 'catalog', { configurable: true, enumerable: true, get: throwingGetter })
    Object.defineProperty(source, Symbol('late-source-state'), { configurable: true, enumerable: true, get: throwingGetter })

    const first = provider.require('test-package', '1.0.0')
    const second = provider.require('test-package', '1.0.0')
    expect(first.version).toBe('1.0.0')
    expect(second.catalog.pages[0]!.title).toBe('Home')
    expect(first.runtime).not.toBe(second.runtime)
    expect(runtimeFactoryCalls).toBe(3)
    expect(getterCalls).toBe(0)
  })

  it('defensively clones every mutable value returned by require', () => {
    const provider = new TemplatePackageProvider([createTestTemplatePackage])
    const first = provider.require('test-package', '1.0.0')

    first.version = '9.9.9'
    ;(first.themeIds as string[])[0] = 'mutated'
    registerEditorCore(first.components, descriptor('content.injected'))
    const firstHero = first.editorComponents.get('content.hero')!
    firstHero.allowedParents.push('content.injected')
    firstHero.slots.default!.accepts.push('content.injected')
    firstHero.defaultProps.heading = 'Mutated'
    firstHero.inspector[0]!.label = 'Mutated'
    const select = firstHero.inspector.find((field) => field.kind === 'select')
    if (select?.kind === 'select') {
      select.options[0]!.label = 'Mutated'
    }
    first.editorComponents.clear()
    first.catalog.pages[0]!.title = 'Mutated'
    ;(first.catalog.themes[0]!.tokens as Record<string, string>).injected = 'Mutated'

    const second = provider.require('test-package', '1.0.0')
    const secondHero = second.editorComponents.get('content.hero')!
    expect(second.version).toBe('1.0.0')
    expect(second.themeIds).toEqual(['default'])
    expect(second.catalog.pages[0]!.title).toBe('Home')
    expect(second.catalog.themes[0]!.tokens.injected).toBeUndefined()
    expect(second.components.get('content.injected', 1)).toBeUndefined()
    expect(secondHero.allowedParents).not.toContain('content.injected')
    expect(secondHero.slots.default!.accepts).not.toContain('content.injected')
    expect(secondHero.defaultProps.heading).not.toBe('Mutated')
    expect(secondHero.inspector[0]!.label).toBe('Heading')
    expect(
      secondHero.inspector.find((field) => field.kind === 'select'),
    ).toMatchObject({
      options: [{ label: 'Calm', value: 'calm' }],
    })
  })

  it('loads the deterministic preview component', async () => {
    const provider = new TemplatePackageProvider([createTestTemplatePackage])
    const preview = await provider
      .require('test-package', '1.0.0')
      .editorComponents.get('content.hero')!
      .preview()

    expect(preview).toMatchObject({ name: 'TestTemplatePreview' })
    expect(h(preview).type).toBe(preview)
  })
})
