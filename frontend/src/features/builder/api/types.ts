import type { BuilderCommand } from '../core/commands'
import type { BuilderDocument } from '../core/types'

export const BUILDER_EDIT_PERMISSION = 'builder.edit'

export interface BuilderDocumentEnvelope {
  projectName?: string
  document: BuilderDocument
  revision: number
  pageRevisions: Record<string, number>
  etag: string
  requestId: string
}

export interface CommandBatchPayload {
  baseRevision: number
  pageId?: string
  basePageRevision?: number
  clientSessionId: string
  commands: BuilderCommand[]
}

export type TemplateKind = 'official' | 'personal'

export type TemplateStatus = 'draft' | 'published' | 'archived'

export interface PageQuery {
  limit?: number
  cursor?: string
}

export interface TemplateFilter extends PageQuery {
  kind?: TemplateKind
  status?: TemplateStatus
  templatePackageId?: string
}

export interface TemplateSummary {
  id: string
  templatePackageId: string
  templatePackageVersion: string
  ownerId?: string
  kind: TemplateKind
  name: string
  slug: string
  description?: string
  status: TemplateStatus
  currentVersionNumber?: number
  createdAt: string
  updatedAt: string
}

export interface SiteProject {
  projectId: string
  documentId: string
  name: string
  templateName?: string
  pageCount: number
  latestVersion: number
  updatedAt: string
}

export interface SiteProjectPage {
  projects: SiteProject[]
  nextCursor?: string
}

export interface TemplatePage {
  templates: TemplateSummary[]
  nextCursor?: string
  requestId: string
}

export interface CloneTemplatePayload {
  versionNumber: number
  presetId?: string
  themeId?: string
  projectName: string
  projectDescription?: string
}

export interface BuilderProject {
  id: string
  name: string
  description?: string
  status: 'draft'
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface CloneTemplateResult {
  project: BuilderProject
  document: BuilderDocumentEnvelope
  requestId: string
}

export interface CreateVersionPayload {
  label?: string
  description?: string
  baseRevision: number
}

export interface VersionSummary {
  id: string
  documentId: string
  versionNumber: number
  sourceRevision: number
  schemaVersion: number
  label?: string
  description?: string
  contentSha256: string
  createdBy?: string
  createdAt: string
}

export interface StoredVersion extends VersionSummary {
  document: BuilderDocument
  requestId: string
}

export interface VersionPage {
  versions: VersionSummary[]
  nextCursor?: string
  requestId: string
}

export interface SitePublication {
  versionId: string
  versionNumber: number
}

export interface PublishVersionPayload {
  versionId: string
  /** 空字符串表示读取时该站点尚未发布。 */
  expectedVersionId: string
}

export interface SavePersonalTemplatePayload {
  name: string
  slug: string
  description?: string
  baseRevision: number
}

export interface StoredTemplateVersion {
  template: TemplateSummary
  id: string
  templateId: string
  templatePackageVersion: string
  versionNumber: number
  schemaVersion: number
  document: BuilderDocument
  contentSha256: string
  releaseNotes?: string
  createdBy: string
  createdAt: string
  requestId: string
}

export interface RestoreVersionPayload {
  baseRevision: number
}

export interface BuilderApiClient {
  getDocument(documentId: string): Promise<BuilderDocumentEnvelope>
  applyCommands(
    documentId: string,
    payload: CommandBatchPayload,
    etag: string,
    idempotencyKey: string,
  ): Promise<BuilderDocumentEnvelope>
  listTemplates(filter?: TemplateFilter): Promise<TemplatePage>
  cloneTemplate(
    templateId: string,
    payload: CloneTemplatePayload,
    idempotencyKey: string,
  ): Promise<CloneTemplateResult>
  createVersion(
    documentId: string,
    payload: CreateVersionPayload,
    etag: string,
  ): Promise<StoredVersion>
  getVersion(documentId: string, versionId: string): Promise<StoredVersion>
  listVersions(documentId: string, page?: PageQuery): Promise<VersionPage>
  getPublication(documentId: string): Promise<SitePublication | null>
  publishVersion(documentId: string, payload: PublishVersionPayload): Promise<SitePublication>
  restoreVersion(
    documentId: string,
    versionId: string,
    payload: RestoreVersionPayload,
    etag: string,
  ): Promise<BuilderDocumentEnvelope>
  savePersonalTemplate(
    documentId: string,
    payload: SavePersonalTemplatePayload,
    etag: string,
  ): Promise<StoredTemplateVersion>
}

export class BuilderApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId: string,
    cause?: unknown,
  ) {
    super(message, { cause })
    this.name = 'BuilderApiError'
  }
}
