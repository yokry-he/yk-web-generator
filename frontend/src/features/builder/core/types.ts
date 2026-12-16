export const BUILDER_SCHEMA_VERSION = 2 as const

export type BuilderSchemaVersion = typeof BUILDER_SCHEMA_VERSION

export type BuilderNodeKind =
  | 'page-root'
  | 'section'
  | 'container'
  | 'grid'
  | 'stack'
  | 'slot'
  | 'component'

export type BreakpointId = 'mobile' | 'tablet' | 'desktop'

/** Values that can cross the editor persistence and Go API boundary unchanged. */
export type BuilderJsonValue =
  | null
  | string
  | number
  | boolean
  | BuilderJsonValue[]
  | { [key: string]: BuilderJsonValue }

export interface BreakpointDefinition {
  id: BreakpointId
  minWidth: number
}

export interface ResponsiveValue<T> {
  base: T
  tablet?: T
  desktop?: T
}

export interface DataBinding {
  sourceId: string
  path: string
}

export interface BuilderEffectConfig {
  id: string
  enabled: boolean
  intensity: 'low' | 'medium' | 'high'
  options: Record<string, string | number | boolean>
}

export interface BuilderNode {
  id: string
  kind: BuilderNodeKind
  componentType: string
  componentVersion: number
  props: Record<string, BuilderJsonValue>
  styles: Record<string, ResponsiveValue<BuilderJsonValue>>
  responsive: Record<string, ResponsiveValue<BuilderJsonValue>>
  effects: BuilderEffectConfig[]
  bindings: Record<string, DataBinding>
  visibility: ResponsiveValue<boolean>
  editor: { locked: boolean; label?: string }
  children: Record<string, BuilderNode[]>
}

export interface BuilderPage {
  id: string
  key: string
  title: string
  routePath: string
  sortOrder: number
  seo: { title: string; description: string }
  root: BuilderNode
}

export interface ProjectComponentField {
  key: string
  label: string
  nodeId: string
  property: string
}

export interface ProjectComponentDefinition {
  name: string
  root: BuilderNode
  fields: ProjectComponentField[]
}

export interface BuilderDocument {
  projectComponents?: Record<string, ProjectComponentDefinition>
  id: string
  projectId: string
  templatePackageId: string
  templatePackageVersion: string
  schemaVersion: BuilderSchemaVersion
  revision: number
  globalSettings: {
    defaultThemeId: string
    breakpoints: BreakpointDefinition[]
    typography: { display: string; body: string; mono: string }
    seoDefaults: { titleSuffix: string; description: string }
  }
  dataSources: Record<string, BuilderJsonValue>
  assetIds: string[]
  pages: BuilderPage[]
}
