import { defineComponent, h, type Component } from 'vue'

import { createFixtureRegistry } from '../core/registry'
import type {
  EditorComponentDescriptor,
  InspectorField,
  TemplatePackage,
} from './types'

const preview: Component = defineComponent({
  name: 'TestTemplatePreview',
  setup: () => () =>
    h(
      'div',
      { 'data-template-package': 'test-package' },
      'Test package preview',
    ),
})

function displayName(type: string): string {
  const name = type.split('.').at(-1) ?? type
  return name
    .split('-')
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ')
}

function inspector(type: string): InspectorField[] {
  if (type !== 'content.hero') {
    return []
  }
  return [
    {
      kind: 'text',
      key: 'heading',
      label: 'Heading',
      required: true,
      maxLength: 120,
      group: 'content',
      capability: 'content',
      target: { type: 'UpdateProps', property: 'heading' },
    },
    {
      kind: 'select',
      key: 'tone',
      label: 'Tone',
      options: [{ label: 'Calm', value: 'calm' }],
      group: 'content',
      capability: 'content',
      target: { type: 'UpdateProps', property: 'tone' },
    },
  ]
}

/** Creates the deterministic package fixture used by editor protocol tests. */
export function createTestTemplatePackage(): TemplatePackage {
  const components = createFixtureRegistry()
  const editorComponents = new Map<string, EditorComponentDescriptor>()

  for (const descriptor of components.list()) {
    editorComponents.set(descriptor.type, {
      ...descriptor,
      displayName: displayName(descriptor.type),
      category: descriptor.type.startsWith('layout.') ? 'layout' : 'content',
      inspector: inspector(descriptor.type),
      preview: async () => preview,
    })
  }

  return {
    id: 'test-package',
    version: '1.0.0',
    components,
    editorComponents,
    themeIds: ['default'],
    catalog: {
      pages: [{ key: 'home', route: '/', title: 'Home' }],
      presets: [],
      themes: [{ id: 'default', name: 'Default', mode: 'light', motionScale: 1, backgroundEffect: null, tokens: {} }],
      effects: [
        {
          id: 'scroll-reveal', runtime: 'motion', compatibleComponents: ['content.hero'], conflicts: [],
          fallback: 'Hero content remains visible.', performanceTier: 1,
        },
        {
          id: 'particle-field', runtime: 'webgl', compatibleComponents: ['content.hero'], conflicts: ['shader-gradient'],
          fallback: 'Hero content remains visible.', performanceTier: 3,
        },
        {
          id: 'shader-gradient', runtime: 'webgl', compatibleComponents: ['content.hero'], conflicts: ['particle-field'],
          fallback: 'Hero content remains visible.', performanceTier: 3,
        },
      ],
      assets: [],
      output: { routes: ['/'], entry: 'src/main.ts', minimumViewportWidth: 320, horizontalOverflow: 'contained' },
      migrations: [],
    },
    runtime: {
      themes: {
        apply: (root, themeId) => {
          const previous = root.getAttribute('data-theme')
          root.setAttribute('data-theme', themeId)
          return { dispose: () => previous === null ? root.removeAttribute('data-theme') : root.setAttribute('data-theme', previous) }
        },
        createPreference: ({ root, projectThemeId }) => {
          let themeId = projectThemeId
          let preference = projectThemeId
          let application = createTestThemeApplication(root, themeId)
          return {
            get themeId() { return themeId },
            get preference() { return preference },
            select(value) {
              application.dispose()
              preference = value
              themeId = value === 'follow-system' ? projectThemeId : value
              application = createTestThemeApplication(root, themeId)
            },
            dispose: () => application.dispose(),
          }
        },
      },
      effects: { resolve: () => [] },
    },
  }
}

function createTestThemeApplication(root: HTMLElement, themeId: string) {
  const previous = root.getAttribute('data-theme')
  root.setAttribute('data-theme', themeId)
  return { dispose: () => previous === null ? root.removeAttribute('data-theme') : root.setAttribute('data-theme', previous) }
}
