import type {
  BuilderApiClient,
  BuilderProject,
  BuilderDocumentEnvelope,
  CloneTemplatePayload,
  CloneTemplateResult,
  CommandBatchPayload,
  CreateVersionPayload,
  PageQuery,
  PublishVersionPayload,
  SiteProjectPage,
  SitePublication,
  RestoreVersionPayload,
  SavePersonalTemplatePayload,
  StoredTemplateVersion,
  StoredVersion,
  TemplateFilter,
  TemplatePage,
  VersionPage,
  VersionSummary,
} from './types'
import { BuilderApiError } from './types'
import type { BuilderDocument } from '../core/types'
import { authSession } from '../../auth/session'
import type { ApplicationRequestSource } from '../../auth/session'

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT'
  body?: unknown
  etag?: string
  idempotencyKey?: string
  requireIdempotencyKey?: boolean
  requireEtag?: boolean
  validateBody?: (value: unknown) => boolean
  validateRequestBody?: (value: unknown) => boolean
  requestEtagDocumentId?: string
  requestEtagRevision?: number
  responseEtagDocumentId?: string
  responseDocument?: (
    value: unknown,
  ) => Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'> | undefined
}

interface TransportResult<T> {
  body: T
  etag: string
  requestId: string
}

interface ErrorEnvelope {
  error?: {
    code?: unknown
    message?: unknown
  }
}

interface DecodedErrorEnvelope {
  error: {
    code: string
    message: string
  }
}

interface DecodedBuilderEtag {
  value: string
  documentId: string
  revision: number
}

const INVALID_ERROR_MESSAGE =
  'Builder API returned an invalid error response.'
const INVALID_SUCCESS_MESSAGE =
  'Builder API returned an invalid success response.'
const INVALID_ETAG_MESSAGE = 'Builder API request ETag is invalid.'
const INVALID_IDEMPOTENCY_KEY_MESSAGE =
  'Builder API idempotency key is invalid.'

const repositoryIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const builderEtagPattern =
  /^builder-([A-Za-z0-9][A-Za-z0-9_-]{0,63})-r(0|[1-9][0-9]*)$/
const idempotencyKeyPattern = /^[a-z0-9][a-z0-9._:-]{0,189}$/
const checksumPattern = /^[a-f0-9]{64}$/
const builderNodeKinds = new Set([
  'page-root',
  'section',
  'container',
  'grid',
  'stack',
  'slot',
  'component',
])
const breakpointIds = new Set(['mobile', 'tablet', 'desktop'])
const effectIntensities = new Set(['low', 'medium', 'high'])
const templateKinds = new Set(['official', 'personal'])
const templateStatuses = new Set(['draft', 'published', 'archived'])

function pathId(value: string): string {
  return encodeURIComponent(value)
}

function quoteEtag(
  etag: string,
  expectedDocumentId?: string,
  expectedRevision?: number,
): string {
  const decoded = parseBuilderEtag(etag)
  if (
    decoded === undefined ||
    (expectedDocumentId !== undefined &&
      decoded.documentId !== expectedDocumentId) ||
    (expectedRevision !== undefined && decoded.revision !== expectedRevision)
  ) {
    throw new BuilderApiError(0, 'invalid_etag', INVALID_ETAG_MESSAGE, '')
  }
  return `"${decoded.value}"`
}

function parseBuilderEtag(etag: string): DecodedBuilderEtag | undefined {
  const match = builderEtagPattern.exec(etag)
  if (match === null) return undefined
  const revision = Number(match[2])
  if (!Number.isSafeInteger(revision)) return undefined
  return { value: etag, documentId: match[1]!, revision }
}

function decodeWireEtag(etag: string): DecodedBuilderEtag | undefined {
  if (
    etag.length < 3 ||
    etag[0] !== '"' ||
    etag[etag.length - 1] !== '"'
  ) {
    return undefined
  }
  const value = etag.slice(1, -1)
  return value.includes('"') ? undefined : parseBuilderEtag(value)
}

function appendPageQuery(query: URLSearchParams, page?: PageQuery): void {
  if (page?.limit !== undefined) query.set('limit', String(page.limit))
  if (page?.cursor !== undefined) query.set('cursor', page.cursor)
}

function withQuery(path: string, query: URLSearchParams): string {
  const encoded = query.toString()
  return encoded === '' ? path : `${path}?${encoded}`
}

function isErrorBody(value: unknown): value is DecodedErrorEnvelope {
  if (typeof value !== 'object' || value === null) return false
  const error = (value as ErrorEnvelope).error
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof error.code === 'string' &&
    error.code !== '' &&
    typeof error.message === 'string' &&
    error.message !== ''
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(value)
  return required.every((key) => Object.hasOwn(value, key))
    && keys.every((key) => required.includes(key) || optional.includes(key))
}

function isSafeRevision(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

function isPositiveSafeInteger(value: unknown): value is number {
  return isSafeRevision(value) && value > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function isRepositoryId(value: unknown): value is string {
  return typeof value === 'string' && repositoryIdPattern.test(value)
}

function isPublicationBody(value: unknown): value is { publication: SitePublication | null } {
  if (!isRecord(value) || !hasOnlyKeys(value, ['publication'])) return false
  const live = value.publication
  return live === null || (isRecord(live) && hasOnlyKeys(live, ['versionId', 'versionNumber'])
    && isRepositoryId(live.versionId) && isPositiveSafeInteger(live.versionNumber))
}

function isPublishVersionPayload(value: unknown): value is PublishVersionPayload {
  return isRecord(value) && hasOnlyKeys(value, ['versionId', 'expectedVersionId'])
    && isRepositoryId(value.versionId) && (value.expectedVersionId === '' || isRepositoryId(value.expectedVersionId))
}

function isRecordOf(
  value: unknown,
  validator: (entry: unknown) => boolean,
): value is Record<string, unknown> {
  return isRecord(value) && Object.values(value).every(validator)
}

function isBuilderJsonValue(value: unknown): boolean {
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const current = pending.pop()
    if (
      current === null ||
      typeof current === 'string' ||
      typeof current === 'boolean'
    ) {
      continue
    }
    if (isFiniteNumber(current)) continue
    if (Array.isArray(current)) {
      for (let index = 0; index < current.length; index += 1)
        pending.push(current[index])
      continue
    }
    if (isRecord(current)) {
      for (const entry of Object.values(current)) pending.push(entry)
      continue
    }
    return false
  }
  return true
}

function isResponsiveValue(
  value: unknown,
  validator: (entry: unknown) => boolean,
): boolean {
  return (
    isRecord(value) &&
    Object.hasOwn(value, 'base') &&
    validator(value.base) &&
    (value.tablet === undefined || validator(value.tablet)) &&
    (value.desktop === undefined || validator(value.desktop))
  )
}

function isDataBinding(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.sourceId) &&
    isString(value.path)
  )
}

function isBuilderEffect(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.id) &&
    typeof value.enabled === 'boolean' &&
    typeof value.intensity === 'string' &&
    effectIntensities.has(value.intensity) &&
    isRecordOf(
      value.options,
      (option) =>
        typeof option === 'string' ||
        typeof option === 'boolean' ||
        isFiniteNumber(option),
    )
  )
}

function isBuilderNodeTree(root: unknown): boolean {
  const pending = [root]
  while (pending.length > 0) {
    const node = pending.pop()
    if (
      !isRecord(node) ||
      !isNonEmptyString(node.id) ||
      typeof node.kind !== 'string' ||
      !builderNodeKinds.has(node.kind) ||
      !isNonEmptyString(node.componentType) ||
      !isPositiveSafeInteger(node.componentVersion) ||
      !isRecordOf(node.props, isBuilderJsonValue) ||
      !isRecordOf(node.styles, (entry) =>
        isResponsiveValue(entry, isBuilderJsonValue),
      ) ||
      !isRecordOf(node.responsive, (entry) =>
        isResponsiveValue(entry, isBuilderJsonValue),
      ) ||
      !Array.isArray(node.effects) ||
      !node.effects.every(isBuilderEffect) ||
      !isRecordOf(node.bindings, isDataBinding) ||
      !isResponsiveValue(node.visibility, (entry) =>
        typeof entry === 'boolean',
      ) ||
      !isRecord(node.editor) ||
      typeof node.editor.locked !== 'boolean' ||
      !isOptionalString(node.editor.label) ||
      !isRecord(node.children)
    ) {
      return false
    }
    for (const children of Object.values(node.children)) {
      if (!Array.isArray(children)) return false
      for (let index = 0; index < children.length; index += 1)
        pending.push(children[index])
    }
  }
  return true
}

function isBuilderPage(value: unknown): boolean {
  return (
    isRecord(value) &&
    isRepositoryId(value.id) &&
    isString(value.key) &&
    isString(value.title) &&
    isString(value.routePath) &&
    isSafeRevision(value.sortOrder) &&
    isRecord(value.seo) &&
    isString(value.seo.title) &&
    isString(value.seo.description) &&
    isBuilderNodeTree(value.root)
  )
}

/**
 * Validates the persisted Builder API transport shape only. Package registry
 * semantics are checked when an editor session loads the document.
 */
function isBuilderDocument(value: unknown): value is BuilderDocument {
  if (
    !isRecord(value) ||
    !isRepositoryId(value.id) ||
    !isRepositoryId(value.projectId) ||
    !isNonEmptyString(value.templatePackageId) ||
    !isNonEmptyString(value.templatePackageVersion) ||
    value.schemaVersion !== 2 ||
    !isSafeRevision(value.revision) ||
    !isRecord(value.globalSettings) ||
    !isString(value.globalSettings.defaultThemeId) ||
    !Array.isArray(value.globalSettings.breakpoints) ||
    !value.globalSettings.breakpoints.every(
      (breakpoint) =>
        isRecord(breakpoint) &&
        typeof breakpoint.id === 'string' &&
        breakpointIds.has(breakpoint.id) &&
        isFiniteNumber(breakpoint.minWidth) &&
        breakpoint.minWidth >= 0,
    ) ||
    !isRecord(value.globalSettings.typography) ||
    !isString(value.globalSettings.typography.display) ||
    !isString(value.globalSettings.typography.body) ||
    !isString(value.globalSettings.typography.mono) ||
    !isRecord(value.globalSettings.seoDefaults) ||
    !isString(value.globalSettings.seoDefaults.titleSuffix) ||
    !isString(value.globalSettings.seoDefaults.description) ||
    !isRecordOf(value.dataSources, isBuilderJsonValue) ||
    !Array.isArray(value.assetIds) ||
    !value.assetIds.every(isString) ||
    !Array.isArray(value.pages) ||
    !value.pages.every(isBuilderPage)
  ) {
    return false
  }
  return true
}

function isDocumentBody(
  value: unknown,
): value is Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'> {
  if (
    !isRecord(value) ||
    !isOptionalString(value.projectName) ||
    !isBuilderDocument(value.document) ||
    !isSafeRevision(value.revision) ||
    value.document.revision !== value.revision ||
    !isRecordOf(value.pageRevisions, isSafeRevision) ||
    Object.keys(value.pageRevisions).length !== value.document.pages.length
  ) {
    return false
  }
  const pageRevisions = value.pageRevisions
  return value.document.pages.every((page) =>
    Object.hasOwn(pageRevisions, page.id),
  )
}

function isTemplateSummary(value: unknown): boolean {
  if (
    !isRecord(value) ||
    !isRepositoryId(value.id) ||
    !isRepositoryId(value.templatePackageId) ||
    !isNonEmptyString(value.templatePackageVersion) ||
    typeof value.kind !== 'string' ||
    !templateKinds.has(value.kind) ||
    typeof value.status !== 'string' ||
    !templateStatuses.has(value.status) ||
    !isNonEmptyString(value.name) ||
    !isNonEmptyString(value.slug) ||
    !isOptionalString(value.description) ||
    (value.currentVersionNumber !== undefined &&
      !isPositiveSafeInteger(value.currentVersionNumber)) ||
    !isTimestamp(value.createdAt) ||
    !isTimestamp(value.updatedAt)
  ) {
    return false
  }
  return value.kind === 'official'
    ? value.ownerId === undefined
    : isRepositoryId(value.ownerId)
}

function isTemplatePageBody(value: unknown): boolean {
  return (
    isRecord(value) &&
    Array.isArray(value.templates) &&
    value.templates.every(isTemplateSummary) &&
    (value.nextCursor === undefined || typeof value.nextCursor === 'string')
  )
}

function isBuilderProject(value: unknown): value is BuilderProject {
  return (
    isRecord(value) &&
    isRepositoryId(value.id) &&
    isNonEmptyString(value.name) &&
    isOptionalString(value.description) &&
    value.status === 'draft' &&
    isNonEmptyString(value.createdBy) &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt)
  )
}

function isCloneBody(value: unknown): boolean {
  return (
    isRecord(value) &&
    isBuilderProject(value.project) &&
    isDocumentBody(value.document) &&
    value.document.document.projectId === value.project.id &&
    value.document.revision === 0
  )
}

const versionSummaryRequiredKeys = [
  'id', 'documentId', 'versionNumber', 'sourceRevision', 'schemaVersion',
  'contentSha256', 'createdAt',
] as const
const versionSummaryOptionalKeys = ['label', 'description', 'createdBy'] as const

function hasVersionSummaryFields(value: Record<string, unknown>): boolean {
  return (
    isRepositoryId(value.id) &&
    isRepositoryId(value.documentId) &&
    isPositiveSafeInteger(value.versionNumber) &&
    isSafeRevision(value.sourceRevision) &&
    isPositiveSafeInteger(value.schemaVersion) &&
    isOptionalString(value.label) &&
    isOptionalString(value.description) &&
    typeof value.contentSha256 === 'string' &&
    checksumPattern.test(value.contentSha256) &&
    isOptionalString(value.createdBy) &&
    isTimestamp(value.createdAt)
  )
}

function isVersionSummary(value: unknown): value is VersionSummary {
  return isRecord(value)
    && hasOnlyKeys(value, versionSummaryRequiredKeys, versionSummaryOptionalKeys)
    && hasVersionSummaryFields(value)
}

function isStoredVersionBody(
  value: unknown,
): value is Omit<StoredVersion, 'requestId'> {
  if (!isRecord(value) || !hasOnlyKeys(
    value,
    [...versionSummaryRequiredKeys, 'document'],
    versionSummaryOptionalKeys,
  ) || !hasVersionSummaryFields(value)) return false
  const document = value.document
  return (
    isBuilderDocument(document) &&
    document.id === value.documentId &&
    document.revision === value.sourceRevision &&
    document.schemaVersion === value.schemaVersion
  )
}

function isVersionPageBody(
  value: unknown,
): value is Omit<VersionPage, 'requestId'> {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, ['versions'], ['nextCursor']) &&
    Array.isArray(value.versions) &&
    value.versions.every(isVersionSummary) &&
    (value.nextCursor === undefined || typeof value.nextCursor === 'string')
  )
}

function isSavePersonalTemplatePayload(value: unknown): value is SavePersonalTemplatePayload {
  return isRecord(value)
    && hasOnlyKeys(value, ['name', 'slug', 'baseRevision'], ['description'])
    && typeof value.name === 'string' && value.name.trim() !== '' && Array.from(value.name).length <= 190
    && typeof value.slug === 'string' && value.slug.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.slug)
    && (value.description === undefined || typeof value.description === 'string'
      && new TextEncoder().encode(value.description).byteLength <= 65_535)
    && isSafeRevision(value.baseRevision)
}

function isStoredTemplateVersionForDocument(
  value: unknown,
  documentId: string,
  sourceRevision: number,
): value is Omit<StoredTemplateVersion, 'requestId'> {
  if (!isRecord(value) || !hasOnlyKeys(value, [
    'template', 'id', 'templateId', 'templatePackageVersion', 'versionNumber', 'schemaVersion',
    'document', 'contentSha256', 'createdBy', 'createdAt',
  ], ['releaseNotes'])) return false
  if (!isTemplateSummary(value.template) || !isRecord(value.template)
    || !hasOnlyKeys(value.template, [
      'id', 'templatePackageId', 'templatePackageVersion', 'ownerId', 'kind', 'name', 'slug', 'status',
      'currentVersionNumber', 'createdAt', 'updatedAt',
    ], ['description'])) return false
  return value.template.kind === 'personal'
    && isRepositoryId(value.template.ownerId)
    && value.template.status === 'draft'
    && isRepositoryId(value.id)
    && isRepositoryId(value.templateId)
    && value.templateId === value.template.id
    && isNonEmptyString(value.templatePackageVersion)
    && value.templatePackageVersion === value.template.templatePackageVersion
    && isPositiveSafeInteger(value.versionNumber)
    && value.template.currentVersionNumber === value.versionNumber
    && value.schemaVersion === 2
    && isBuilderDocument(value.document)
    && value.document.id === documentId
    && value.document.revision === sourceRevision
    && value.document.templatePackageId === value.template.templatePackageId
    && value.document.templatePackageVersion === value.templatePackageVersion
    && typeof value.contentSha256 === 'string' && checksumPattern.test(value.contentSha256)
    && isOptionalString(value.releaseNotes)
    && value.createdBy === value.template.ownerId
    && isTimestamp(value.createdAt)
}

function directDocumentBody(
  value: unknown,
): Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'> | undefined {
  return isDocumentBody(value) ? value : undefined
}

function clonedDocumentBody(
  value: unknown,
): Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'> | undefined {
  return isRecord(value) && isDocumentBody(value.document)
    ? value.document
    : undefined
}

function isStoredVersionForDocument(
  value: unknown,
  documentId: string,
  sourceRevision: number,
): boolean {
  return isStoredVersionBody(value)
    && value.documentId === documentId
    && value.sourceRevision === sourceRevision
    && value.document.revision === sourceRevision
}

function isVersionPageForDocument(
  value: unknown,
  documentId: string,
): boolean {
  return (
    isVersionPageBody(value) &&
    value.versions.every((version) => version.documentId === documentId)
  )
}

async function decodeJSON(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

function documentEnvelope(
  body: Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'>,
  result: Pick<TransportResult<unknown>, 'etag' | 'requestId'>,
): BuilderDocumentEnvelope {
  return { ...body, etag: result.etag, requestId: result.requestId }
}

type BuilderRequestSource = ApplicationRequestSource

export function createBuilderApiClient(
  source: BuilderRequestSource = authSession,
): BuilderApiClient & { listSiteProjects(page?: PageQuery): Promise<SiteProjectPage> } {
  async function request<T>(
    path: string,
    options: RequestOptions = {},
  ): Promise<TransportResult<T>> {
    if (
      (options.requireIdempotencyKey && options.idempotencyKey === undefined) ||
      (options.idempotencyKey !== undefined &&
        !idempotencyKeyPattern.test(options.idempotencyKey))
    ) {
      throw new BuilderApiError(
        0,
        'invalid_idempotency_key',
        INVALID_IDEMPOTENCY_KEY_MESSAGE,
        '',
      )
    }
    const headers: Record<string, string> = {}
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.etag !== undefined)
      headers['If-Match'] = quoteEtag(
        options.etag,
        options.requestEtagDocumentId,
        options.requestEtagRevision,
      )
    if (options.idempotencyKey !== undefined)
      headers['Idempotency-Key'] = options.idempotencyKey

    let serializedBody: string | undefined
    if (options.body !== undefined) {
      if (options.validateRequestBody?.(options.body) === false) {
        throw new BuilderApiError(0, 'invalid_request_body', 'Builder API request body is invalid.', '')
      }
      try {
        serializedBody = JSON.stringify(options.body)
      } catch (cause) {
        throw new BuilderApiError(
          0,
          'invalid_request_body',
          'Builder API request body is invalid.',
          '',
          cause,
        )
      }
      if (serializedBody === undefined) {
        throw new BuilderApiError(
          0,
          'invalid_request_body',
          'Builder API request body is invalid.',
          '',
        )
      }
    }

    let response: Response
    try {
      response = await source.request(path, {
        method: options.method ?? 'GET',
        headers,
        body: serializedBody,
      })
    } catch (cause) {
      throw new BuilderApiError(
        0,
        'network_error',
        'Builder API request failed.',
        '',
        cause,
      )
    }

    const requestId = response.headers.get('X-Request-ID') ?? ''
    const decoded = await decodeJSON(response)
    if (!response.ok) {
      if (!isErrorBody(decoded)) {
        throw new BuilderApiError(
          response.status,
          'invalid_error_response',
          INVALID_ERROR_MESSAGE,
          requestId,
        )
      }
      throw new BuilderApiError(
        response.status,
        decoded.error.code,
        decoded.error.message,
        requestId,
      )
    }
    if (decoded === undefined || options.validateBody?.(decoded) === false) {
      throw new BuilderApiError(
        response.status,
        'invalid_success_response',
        INVALID_SUCCESS_MESSAGE,
        requestId,
      )
    }

    const rawEtag = response.headers.get('ETag') ?? ''
    const decodedEtag = rawEtag === '' ? undefined : decodeWireEtag(rawEtag)
    const document = options.responseDocument?.(decoded)
    const etagMismatch =
      decodedEtag !== undefined &&
      ((options.responseEtagDocumentId !== undefined &&
        decodedEtag.documentId !== options.responseEtagDocumentId) ||
        (document !== undefined &&
          (decodedEtag.documentId !== document.document.id ||
            decodedEtag.revision !== document.revision)))
    if (
      (rawEtag !== '' && decodedEtag === undefined) ||
      (options.requireEtag && decodedEtag === undefined) ||
      etagMismatch
    ) {
      throw new BuilderApiError(
        response.status,
        'invalid_success_response',
        INVALID_SUCCESS_MESSAGE,
        requestId,
      )
    }
    return {
      body: decoded as T,
      etag: decodedEtag?.value ?? '',
      requestId,
    }
  }

  return {
    async getDocument(documentId) {
      const result = await request<
        Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'>
      >(`/api/builder/documents/${pathId(documentId)}`, {
        requireEtag: true,
        validateBody: isDocumentBody,
        responseEtagDocumentId: documentId,
        responseDocument: directDocumentBody,
      })
      return documentEnvelope(result.body, result)
    },

    async applyCommands(documentId, payload, etag, idempotencyKey) {
      const result = await request<
        Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'>
      >(`/api/builder/documents/${pathId(documentId)}/commands`, {
        method: 'POST',
        body: payload,
        etag,
        requestEtagDocumentId: documentId,
        requestEtagRevision: payload.baseRevision,
        idempotencyKey,
        requireIdempotencyKey: true,
        requireEtag: true,
        validateBody: isDocumentBody,
        responseEtagDocumentId: documentId,
        responseDocument: directDocumentBody,
      })
      return documentEnvelope(result.body, result)
    },

    async listSiteProjects(page: PageQuery = {}) {
      const query = new URLSearchParams()
      appendPageQuery(query, page)
      const result = await request<SiteProjectPage>(withQuery('/api/builder/projects', query), {
        validateBody: value => isRecord(value) && Array.isArray(value.projects)
          && isOptionalString(value.nextCursor) && value.projects.every(item => isRecord(item)
            && isRepositoryId(item.projectId) && isRepositoryId(item.documentId) && isNonEmptyString(item.name)
            && isOptionalString(item.templateName) && isSafeRevision(item.pageCount)
            && isSafeRevision(item.latestVersion) && isTimestamp(item.updatedAt)),
      })
      return result.body
    },

    async listTemplates(filter: TemplateFilter = {}) {
      const query = new URLSearchParams()
      if (filter.kind !== undefined) query.set('kind', filter.kind)
      if (filter.status !== undefined) query.set('status', filter.status)
      if (filter.templatePackageId !== undefined)
        query.set('templatePackageId', filter.templatePackageId)
      appendPageQuery(query, filter)
      const result = await request<Omit<TemplatePage, 'requestId'>>(
        withQuery('/api/builder/templates', query),
        { validateBody: isTemplatePageBody },
      )
      return { ...result.body, requestId: result.requestId }
    },

    async cloneTemplate(
      templateId,
      payload: CloneTemplatePayload,
      idempotencyKey,
    ) {
      const result = await request<
        Omit<CloneTemplateResult, 'document' | 'requestId'> & {
          document: Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'>
        }
      >(`/api/builder/templates/${pathId(templateId)}/clone`, {
        method: 'POST',
        body: payload,
        idempotencyKey,
        requireIdempotencyKey: true,
        requireEtag: true,
        validateBody: isCloneBody,
        responseDocument: clonedDocumentBody,
      })
      return {
        ...result.body,
        document: documentEnvelope(result.body.document, result),
        requestId: result.requestId,
      }
    },

    async createVersion(documentId, payload: CreateVersionPayload, etag) {
      const result = await request<Omit<StoredVersion, 'requestId'>>(
        `/api/builder/documents/${pathId(documentId)}/versions`,
        {
          method: 'POST',
          body: payload,
          etag,
          requestEtagDocumentId: documentId,
          requestEtagRevision: payload.baseRevision,
          validateBody: (value) =>
            isStoredVersionForDocument(value, documentId, payload.baseRevision),
        },
      )
      return { ...result.body, requestId: result.requestId }
    },

    async getVersion(documentId, versionId) {
      const result = await request<Omit<StoredVersion, 'requestId'>>(
        `/api/builder/documents/${pathId(documentId)}/versions/${pathId(versionId)}`,
        { validateBody: value => isStoredVersionBody(value) && value.documentId === documentId && value.id === versionId },
      )
      return { ...result.body, requestId: result.requestId }
    },

    async listVersions(documentId, page) {
      const query = new URLSearchParams()
      appendPageQuery(query, page)
      const result = await request<Omit<VersionPage, 'requestId'>>(
        withQuery(
          `/api/builder/documents/${pathId(documentId)}/versions`,
          query,
        ),
        {
          validateBody: (value) =>
            isVersionPageForDocument(value, documentId),
        },
      )
      return { ...result.body, requestId: result.requestId }
    },

    async getPublication(documentId) {
      const result = await request<{ publication: SitePublication | null }>(
        `/api/builder/documents/${pathId(documentId)}/publication`,
        { validateBody: isPublicationBody },
      )
      return result.body.publication
    },

    async publishVersion(documentId, payload) {
      const result = await request<{ publication: SitePublication }>(
        `/api/builder/documents/${pathId(documentId)}/publication`,
        {
          method: 'PUT',
          body: payload,
          validateRequestBody: isPublishVersionPayload,
          validateBody: value => isPublicationBody(value) && value.publication?.versionId === payload.versionId,
        },
      )
      return result.body.publication
    },

    async restoreVersion(documentId, versionId, payload, etag) {
      const result = await request<
        Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'>
      >(
        `/api/builder/documents/${pathId(documentId)}/versions/${pathId(versionId)}/restore`,
        {
          method: 'POST',
          body: payload as RestoreVersionPayload,
          etag,
          requestEtagDocumentId: documentId,
          requestEtagRevision: payload.baseRevision,
          requireEtag: true,
          validateBody: (value) => isDocumentBody(value)
            && value.revision === payload.baseRevision + 1,
          responseEtagDocumentId: documentId,
          responseDocument: directDocumentBody,
        },
      )
      return documentEnvelope(result.body, result)
    },

    async savePersonalTemplate(documentId, payload, etag) {
      const result = await request<Omit<StoredTemplateVersion, 'requestId'>>(
        `/api/builder/documents/${pathId(documentId)}/templates`,
        {
          method: 'POST',
          body: payload,
          validateRequestBody: isSavePersonalTemplatePayload,
          etag,
          requestEtagDocumentId: documentId,
          requestEtagRevision: payload.baseRevision,
          validateBody: (value) => isStoredTemplateVersionForDocument(
            value, documentId, payload.baseRevision,
          ),
        },
      )
      return { ...result.body, requestId: result.requestId }
    },
  }
}
