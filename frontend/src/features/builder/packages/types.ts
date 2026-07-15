import type { Component } from 'vue'

import type {
  ComponentDescriptor,
  ComponentRegistry,
} from '../core/registry'

export type InspectorField =
  | {
      kind: 'text'
      key: string
      label: string
      required: boolean
      maxLength: number
    }
  | {
      kind: 'number'
      key: string
      label: string
      min: number
      max: number
      step: number
    }
  | {
      kind: 'select'
      key: string
      label: string
      options: Array<{ label: string; value: string }>
    }
  | { kind: 'boolean'; key: string; label: string }

export interface EditorComponentDescriptor extends ComponentDescriptor {
  displayName: string
  category: 'layout' | 'content' | 'media' | 'interaction'
  inspector: InspectorField[]
  preview: () => Promise<Component>
}

export interface TemplatePackage {
  id: string
  version: string
  components: ComponentRegistry
  editorComponents: Map<string, EditorComponentDescriptor>
  themeIds: readonly string[]
}
