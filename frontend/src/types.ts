export interface StackOption {
  id: string
  label: string
  description: string
  tags: string[]
}

// Builder persistence templates are a separate HTTP DTO. They intentionally do
// not extend the legacy generator TemplateOption below.
export type { TemplateSummary as BuilderTemplateSummary } from './features/builder/api/types'

export interface StackCatalog {
  frontends: StackOption[]
  backends: StackOption[]
  features: StackOption[]
  templateFamilies: TemplateFamily[]
  industryPacks: IndustryPack[]
  templates: TemplateOption[]
  presets: PresetOption[]
  themes: ThemeOption[]
  variables: TemplateVariable[]
}

export interface ProjectRequest {
  name: string
  description: string
  frontend: 'vue' | 'react'
  backend: 'go' | 'java' | 'python'
  features: string[]
  designMode: 'operational' | 'minimal' | 'expressive'
  template: string
  industryPack: string
  presets: string[]
  themeIds: string[]
  customThemes: ThemeOption[]
  variables: Record<string, string>
  deliveryMode: 'download' | 'local'
  targetDir: string
}

export interface TemplateOption {
  id: string
  familyId: string
  prototype: string
  label: string
  description: string
  category: string
  tags: string[]
  status: string
  version: string
  owner: string
  source: string
  license: string
  riskLevel: string
  updatedAt: string
  compatibility: string[]
  compatibleIndustries: string[]
  variables: string[]
  optionalVariables: string[]
  presets: string[]
  requiredPresets: string[]
  themes: string[]
  defaultComponentLibrary?: string
  defaultComponentLibraries?: string[]
  supportedComponentLibraries?: string[]
  example?: {
    path: string
    previewUrl: string
    openLabel: string
  }
  files: TemplateFile[]
  quality: Array<{
    id: string
    label: string
    status: string
    detail: string
    severity: string
  }>
}

export interface TemplateFamily {
  id: string
  label: string
  description: string
  category: string
  examples: string[]
  useCases: string[]
  tags: string[]
}

export interface IndustryPack {
  id: string
  label: string
  description: string
  sectors: string[]
  recommendedFamilies: string[]
  defaultVariables: Record<string, string>
  sections: string[]
  presets: string[]
}

export interface TemplateFile {
  path: string
  purpose: string
  required: boolean
  variables: string[]
}

export interface PresetOption {
  id: string
  label: string
  description: string
  preview: string
  tags: string[]
  status: string
}

export interface ThemeOption {
  id: string
  label: string
  description: string
  mode: string
  type: string
  seedColor?: string
  frontendStack?: string
  componentLibrary?: string
  componentLibraries?: string[]
  componentTheme?: ComponentThemeOutput
  componentThemes?: ComponentThemeOutput[]
  tokens: Record<string, string>
  tags: string[]
}

export interface ComponentThemeOutput {
  libraryId: string
  libraryLabel: string
  stack: string
  files: ComponentThemeFile[]
}

export interface ComponentThemeFile {
  path: string
  purpose: string
  content?: string
}

export interface TemplateVariable {
  key: string
  label: string
  value: string
  placeholder: string
}

export interface Blueprint {
  id: string
  name: string
  summary: string
  stack: {
    frontend: string
    backend: string
  }
  template: TemplateOption
  industryPack?: IndustryPack
  presets: PresetOption[]
  themes: ThemeOption[]
  variables: TemplateVariable[]
  routes: Array<{
    path: string
    purpose: string
    accessLevel: string
  }>
  modules: Array<{
    name: string
    responsibility: string
    includes: string[]
  }>
  files: Array<{
    path: string
    purpose: string
    content?: string
  }>
  preview: {
    title: string
    subtitle: string
    primaryCta: string
    sections: string[]
    badges: string[]
  }
  delivery: {
    mode: string
    targetDir?: string
    zipName: string
  }
  quality: Array<{
    id: string
    label: string
    status: string
    detail: string
    severity: string
  }>
  nextSteps: string[]
  accessibility: string[]
  designDecision: string
}

export interface WriteProjectResponse {
  path: string
  files: number
}

export interface GenerationRecord {
  id: string
  name: string
  template: string
  mode: string
  status: string
  fileCount: number
  createdAt: string
}

export interface ProjectRecord {
  id: string
  name: string
  description: string
  templateId: string
  templateLabel: string
  industryPackId: string
  industryPackLabel: string
  frontend: string
  backend: string
  status: string
  fileCount: number
  presets: string[]
  themes: string[]
  createdAt: string
  updatedAt: string
}

export interface ProjectArtifactsResponse {
  projectId: string
  zipName: string
  fileCount: number
  files: Array<{
    path: string
    purpose: string
  }>
}

export interface PreviewSession {
  id: string
  projectId: string
  status: string
  url: string
  runtime: string
  pid: number
  port: number
  command: string[]
  workspaceDir: string
  logPath: string
  fileCount: number
  createdAt: string
  expiresAt: string
}

export interface DeployTarget {
  id: string
  name: string
  type: string
  status: string
  description: string
  host: string
  port: number
  url: string
  settings: Record<string, string>
  createdAt: string
  updatedAt: string
}

export interface DeploymentRun {
  id: string
  projectId: string
  targetId: string
  targetName: string
  targetType: string
  status: string
  runtime: string
  url: string
  pid: number
  port: number
  command: string[]
  workspaceDir: string
  logPath: string
  artifactPath: string
  fileCount: number
  createdAt: string
  updatedAt: string
}

export interface TemplateScanResponse {
  syntax: string
  variables: string[]
  requiredVariables: string[]
  missingVariables: string[]
  extraVariables: string[]
  coverage: number
}

export interface AssetSchema {
  engine: string
  version: string
  migrationPath: string
  tables: AssetTable[]
  sql: string
}

export interface AssetTable {
  name: string
  purpose: string
  columns: string[]
  indexes: string[]
}

export interface MigrationRunResponse {
  engine: string
  version: string
  migrationPath: string
  tables: number
  seedStatements: number
}

export interface LoginRequest {
  email: string
  password: string
}

export interface PlatformPermission {
  id: string
  code: string
  label: string
  description: string
  scope: string
}

export interface PlatformRole {
  id: string
  name: string
  label: string
  description: string
  permissionCodes: string[]
}

export interface PlatformUser {
  id: string
  email: string
  displayName: string
  roleId: string
  status: string
  lastLoginAt?: string
  createdAt: string
}

export interface PlatformSession {
  token: string
  user: PlatformUser
  role: PlatformRole
  permissions: PlatformPermission[]
  expiresAt: string
}

export interface AuditEvent {
  id: string
  actorId: string
  actorEmail: string
  action: string
  resourceType: string
  resourceId: string
  outcome: string
  detail: Record<string, string>
  createdAt: string
}
