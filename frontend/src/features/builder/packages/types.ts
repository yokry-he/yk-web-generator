import type { Component } from 'vue'

import type {
  ComponentAccessibilityDescriptor,
  ComponentDescriptor,
  ComponentEffectDescriptor,
  ComponentPropertySchema,
  ComponentRegistry,
} from '../core/registry'
import type { InspectorCapability } from '../session/capabilities'

export type {
  ComponentAccessibilityDescriptor,
  ComponentEffectDescriptor,
  ComponentPropertySchema,
}

export type InspectorGroup =
  | 'content'
  | 'layout'
  | 'style'
  | 'responsive'
  | 'motion'
  | 'data'
  | 'accessibility'
  | 'advanced'

export type InspectorTarget =
  | { type: 'UpdateProps'; property: string }
  | { type: 'UpdateResponsiveValue'; property: string }
  | { type: 'BindDataSource'; property: string; sourceId: string }
  | { type: 'UpdateVisibility' }
  | {
      type: 'UpdateEffects'
      effectId: string
      property: 'enabled' | 'intensity' | 'option'
      option?: string
    }

interface InspectorFieldBase {
  key: string
  label: string
  group: InspectorGroup
  capability: InspectorCapability
  target: InspectorTarget
  helperText?: string
}

export type InspectorField =
  | (InspectorFieldBase & {
      kind: 'text'
      required: boolean
      maxLength: number
    })
  | (InspectorFieldBase & {
      kind: 'number'
      min: number
      max: number
      step: number
    })
  | (InspectorFieldBase & {
      kind: 'select'
      options: Array<{ label: string; value: string }>
    })
  | (InspectorFieldBase & { kind: 'boolean' })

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
