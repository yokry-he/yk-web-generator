import type { Component } from 'vue'

import type {
  ComponentAccessibilityDescriptor,
  ComponentDescriptor,
  ComponentEffectDescriptor,
  ComponentPropertySchema,
  ComponentRegistry,
} from '../core/registry'
import type { InspectorCapability } from '../session/capabilities'
import type { BuilderJsonValue } from '../core/types'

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
  | (InspectorFieldBase & { kind: 'asset' })
  | (InspectorFieldBase & { kind: 'object' })
  | (InspectorFieldBase & { kind: 'list' })

export interface EditorComponentDescriptor extends ComponentDescriptor {
  displayName: string
  category: 'layout' | 'content' | 'media' | 'interaction'
  inspector: InspectorField[]
  preview: () => Promise<Component>
}

export interface PackagePageDescriptor { key: string; route: string; title: string }
export interface PackagePresetDescriptor { id: string; name: string; content: Record<string, BuilderJsonValue> }
export interface PackageThemeDescriptor {
  id: string
  name: string
  mode: 'light' | 'dark'
  motionScale: number
  backgroundEffect: string | null
  tokens: Readonly<Record<string, string>>
}
export interface PackageEffectDescriptor {
  id: string
  runtime: 'motion' | 'dom' | 'webgl'
  compatibleComponents: readonly string[]
  conflicts: readonly string[]
  fallback: string
  performanceTier: 1 | 2 | 3
}
export interface PackageAssetDescriptor { id: string; path: string; kind: string }
export interface PackageOutputDescriptor {
  routes: readonly string[]
  entry: string
  minimumViewportWidth: number
  horizontalOverflow: 'contained'
}
export interface PackageMigrationDescriptor { from: number; to: number; id: string }

export interface TemplatePackageCatalog {
  pages: readonly PackagePageDescriptor[]
  presets: readonly PackagePresetDescriptor[]
  themes: readonly PackageThemeDescriptor[]
  effects: readonly PackageEffectDescriptor[]
  assets: readonly PackageAssetDescriptor[]
  output: PackageOutputDescriptor
  migrations: readonly PackageMigrationDescriptor[]
}

export interface PackageDisposable { dispose(): void }
export interface PackageThemePreference extends PackageDisposable {
  readonly themeId: string
  readonly preference: string
  select(preference: string): void
}
export interface PackageThemeRuntime {
  apply(root: HTMLElement, themeId: string): PackageDisposable
  createPreference(options: {
    root: HTMLElement
    storage: Pick<Storage, 'getItem' | 'setItem'>
    projectThemeId: string
    systemDark: boolean
    systemColorScheme?: {
      readonly matches: boolean
      addEventListener(type: 'change', listener: (event: { readonly matches: boolean }) => void): void
      removeEventListener(type: 'change', listener: (event: { readonly matches: boolean }) => void): void
    }
  }): PackageThemePreference
}
export interface PackageEffectController extends PackageDisposable {
  readonly state: 'idle' | 'mounted' | 'paused' | 'disposed'
  mount(root: HTMLElement): void
  pause(): void
  resume(): void
}
export interface PackageResolvedEffect {
  id: string
  mode: 'enhanced' | 'static'
  fallback: string
  create(): Promise<PackageEffectController>
}
export interface PackageEffectRuntime {
  resolve(
    componentId: string,
    effectIds: readonly string[],
    capabilities: { reducedMotion: boolean; pointer: 'fine' | 'coarse' | 'none'; hover: boolean; performanceTier: 1 | 2 | 3 },
  ): readonly PackageResolvedEffect[]
}

export interface TemplatePackageRuntime {
  themes: PackageThemeRuntime
  effects: PackageEffectRuntime
}

export interface TemplatePackage {
  id: string
  version: string
  components: ComponentRegistry
  editorComponents: Map<string, EditorComponentDescriptor>
  themeIds: readonly string[]
  catalog: TemplatePackageCatalog
  runtime: TemplatePackageRuntime
}

/** Trusted loader boundary. Every call must create a fresh runtime capability. */
export type TemplatePackageFactory = () => TemplatePackage
