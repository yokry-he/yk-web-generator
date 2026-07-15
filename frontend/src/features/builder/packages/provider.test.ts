import { h } from 'vue'
import { describe, expect, it } from 'vitest'

import { ComponentRegistry } from '../core/registry'
import { TemplatePackageProvider } from './provider'
import { createTestTemplatePackage } from './testPackage'
import type {
  EditorComponentDescriptor,
  TemplatePackage,
} from './types'

function createPackage(
  mutate: (templatePackage: TemplatePackage) => void = () => undefined,
): TemplatePackage {
  const templatePackage = createTestTemplatePackage()
  mutate(templatePackage)
  return templatePackage
}

function descriptor(type: string, version = 1): EditorComponentDescriptor {
  return {
    type,
    version,
    nodeKind: 'component',
    allowedParents: [],
    slots: {},
    defaultProps: {},
    displayName: type,
    category: 'content',
    inspector: [],
    preview: async () => ({ name: `${type}-preview` }),
  }
}

describe('TemplatePackageProvider', () => {
  it('returns independent package registries and rejects unknown IDs', () => {
    const provider = new TemplatePackageProvider([createTestTemplatePackage()])
    const first = provider.require('test-package')
    const second = provider.require('test-package')

    expect(first).not.toBe(second)
    expect(first.components).not.toBe(second.components)
    expect(() => provider.require('personal-site')).toThrow(
      'Unsupported template package personal-site',
    )
  })

  it('rejects duplicate and invalid package IDs', () => {
    const first = createTestTemplatePackage()

    expect(
      () =>
        new TemplatePackageProvider([first, createTestTemplatePackage()]),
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

    expect(provider.require('test-package').version).toBe(version)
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
      components.register(descriptor('content.card', 1))
      components.register(descriptor('content.card', 2))
      components.validateConfiguration()
      new TemplatePackageProvider([
        {
          id: 'versioned-package',
          version: '1.0.0',
          components,
          editorComponents: new Map([
            ['content.card', descriptor('content.card', 1)],
          ]),
          themeIds: ['default'],
        },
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
              },
              {
                kind: 'text',
                key: 'featured',
                label: 'Featured label',
                required: false,
                maxLength: 20,
              },
            ]
          }),
        ]),
    ).toThrow(
      'Duplicate inspector field key featured for package test-package component content.hero@1',
    )
  })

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
    const provider = new TemplatePackageProvider([source])

    source.version = '9.9.9'
    source.themeIds = ['mutated']
    source.components.register(descriptor('content.injected'))
    source.editorComponents.get('content.hero')!.displayName = 'Mutated'
    source.editorComponents.get('content.hero')!.inspector[0]!.label = 'Mutated'
    source.editorComponents.clear()

    const stored = provider.require('test-package')
    expect(stored.version).toBe('1.0.0')
    expect(stored.themeIds).toEqual(['default'])
    expect(stored.components.get('content.injected', 1)).toBeUndefined()
    expect(stored.editorComponents.get('content.hero')!.displayName).toBe(
      'Hero',
    )
    expect(stored.editorComponents.get('content.hero')!.inspector[0]!.label).toBe(
      'Heading',
    )
  })

  it('defensively clones every mutable value returned by require', () => {
    const provider = new TemplatePackageProvider([createTestTemplatePackage()])
    const first = provider.require('test-package')

    first.version = '9.9.9'
    ;(first.themeIds as string[])[0] = 'mutated'
    first.components.register(descriptor('content.injected'))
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

    const second = provider.require('test-package')
    const secondHero = second.editorComponents.get('content.hero')!
    expect(second.version).toBe('1.0.0')
    expect(second.themeIds).toEqual(['default'])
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
    const provider = new TemplatePackageProvider([createTestTemplatePackage()])
    const preview = await provider
      .require('test-package')
      .editorComponents.get('content.hero')!
      .preview()

    expect(preview).toMatchObject({ name: 'TestTemplatePreview' })
    expect(h(preview).type).toBe(preview)
  })
})
