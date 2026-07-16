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
  }
}
