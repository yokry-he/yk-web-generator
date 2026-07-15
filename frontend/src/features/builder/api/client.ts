import type {
  BuilderApiClient,
  BuilderDocumentEnvelope,
  CloneTemplatePayload,
  CloneTemplateResult,
  CommandBatchPayload,
  CreateVersionPayload,
  PageQuery,
  RestoreVersionPayload,
  StoredVersion,
  TemplateFilter,
  TemplatePage,
  VersionPage,
} from './types'
import { BuilderApiError } from './types'

interface RequestOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  etag?: string
  idempotencyKey?: string
  requireEtag?: boolean
  validateBody?: (value: unknown) => boolean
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

const INVALID_ERROR_MESSAGE =
  'Builder API returned an invalid error response.'
const INVALID_SUCCESS_MESSAGE =
  'Builder API returned an invalid success response.'
const MISSING_ETAG_MESSAGE = 'Builder API response is missing its ETag.'

function pathId(value: string): string {
  return encodeURIComponent(value)
}

/** Accepts either the public unquoted ETag or an already quoted wire value. */
function quoteEtag(etag: string): string {
  const unquoted = stripEtagQuotes(etag)
  return `"${unquoted}"`
}

function stripEtagQuotes(etag: string): string {
  return etag.length >= 2 && etag.startsWith('"') && etag.endsWith('"')
    ? etag.slice(1, -1)
    : etag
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

function isSafeRevision(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

function isDocumentBody(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.document)) return false
  if (!isSafeRevision(value.revision) || !isRecord(value.pageRevisions))
    return false
  return (
    typeof value.document.id === 'string' &&
    Object.values(value.pageRevisions).every(isSafeRevision)
  )
}

function isTemplatePageBody(value: unknown): boolean {
  return (
    isRecord(value) &&
    Array.isArray(value.templates) &&
    (value.nextCursor === undefined || typeof value.nextCursor === 'string')
  )
}

function isCloneBody(value: unknown): boolean {
  return (
    isRecord(value) &&
    isRecord(value.project) &&
    typeof value.project.id === 'string' &&
    isDocumentBody(value.document)
  )
}

function isStoredVersionBody(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.documentId === 'string' &&
    isSafeRevision(value.sourceRevision) &&
    isRecord(value.document)
  )
}

function isVersionPageBody(value: unknown): boolean {
  return (
    isRecord(value) &&
    Array.isArray(value.versions) &&
    (value.nextCursor === undefined || typeof value.nextCursor === 'string')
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

export function createBuilderApiClient(
  tokenProvider: () => string,
): BuilderApiClient {
  async function request<T>(
    path: string,
    options: RequestOptions = {},
  ): Promise<TransportResult<T>> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${tokenProvider()}`,
    }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.etag !== undefined)
      headers['If-Match'] = quoteEtag(options.etag)
    if (options.idempotencyKey !== undefined)
      headers['Idempotency-Key'] = options.idempotencyKey

    let response: Response
    try {
      response = await fetch(path, {
        method: options.method ?? 'GET',
        headers,
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
      })
    } catch {
      throw new BuilderApiError(
        0,
        'network_error',
        'Builder API request failed.',
        '',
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
    if (options.requireEtag && rawEtag === '') {
      throw new BuilderApiError(
        response.status,
        'missing_etag',
        MISSING_ETAG_MESSAGE,
        requestId,
      )
    }
    return {
      body: decoded as T,
      etag: stripEtagQuotes(rawEtag),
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
        idempotencyKey,
        requireEtag: true,
        validateBody: isDocumentBody,
      })
      return documentEnvelope(result.body, result)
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

    async cloneTemplate(templateId, payload: CloneTemplatePayload) {
      const result = await request<
        Omit<CloneTemplateResult, 'document' | 'requestId'> & {
          document: Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'>
        }
      >(`/api/builder/templates/${pathId(templateId)}/clone`, {
        method: 'POST',
        body: payload,
        requireEtag: true,
        validateBody: isCloneBody,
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
          validateBody: isStoredVersionBody,
        },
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
        { validateBody: isVersionPageBody },
      )
      return { ...result.body, requestId: result.requestId }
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
          requireEtag: true,
          validateBody: isDocumentBody,
        },
      )
      return documentEnvelope(result.body, result)
    },
  }
}
