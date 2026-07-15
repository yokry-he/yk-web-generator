import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBuilderApiClient } from './client'
import type {
  BuilderDocumentEnvelope,
  CloneTemplatePayload,
  CommandBatchPayload,
  CreateVersionPayload,
  RestoreVersionPayload,
} from './types'
import type { BuilderDocument } from '../core/types'

function document(): BuilderDocument {
  return {
    id: 'bdoc_api',
    projectId: 'project_api',
    templatePackageId: 'personal-site',
    schemaVersion: 1,
    revision: 0,
    globalSettings: {
      defaultThemeId: 'theme-default',
      breakpoints: [
        { id: 'mobile', minWidth: 0 },
        { id: 'tablet', minWidth: 768 },
        { id: 'desktop', minWidth: 1200 },
      ],
      typography: { display: 'Inter', body: 'Inter', mono: 'monospace' },
      seoDefaults: { titleSuffix: '', description: '' },
    },
    dataSources: {},
    assetIds: [],
    pages: [],
  }
}

function documentBody(): Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'> {
  return { document: document(), revision: 0, pageRevisions: {} }
}

function jsonResponse(
  body: unknown,
  init: ResponseInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('builder API client', () => {
  it('returns exposed ETag and request ID', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(documentBody(), {
          headers: {
            ETag: '"builder-bdoc_api-r0"',
            'X-Request-ID': 'req_api',
          },
        }),
      ),
    )

    await expect(
      createBuilderApiClient(() => 'token').getDocument('bdoc_api'),
    ).resolves.toMatchObject({
      etag: 'builder-bdoc_api-r0',
      requestId: 'req_api',
    })
  })

  it('preserves conflict metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            error: {
              code: 'document_revision_conflict',
              message: 'conflict',
            },
          },
          { status: 409, headers: { 'X-Request-ID': 'req_conflict' } },
        ),
      ),
    )

    await expect(
      createBuilderApiClient(() => 'token').getDocument('bdoc_api'),
    ).rejects.toMatchObject({
      status: 409,
      code: 'document_revision_conflict',
      requestId: 'req_conflict',
    })
  })

  it('posts commands with the exact precondition and idempotency headers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        { ...documentBody(), revision: 1 },
        {
          headers: {
            ETag: '"builder-bdoc_api-r1"',
            'X-Request-ID': 'req_commands',
          },
        },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const payload: CommandBatchPayload = {
      baseRevision: 0,
      pageId: 'home',
      basePageRevision: 0,
      clientSessionId: 'session_api',
      commands: [{ type: 'ApplyTheme', themeId: 'theme-midnight' }],
    }

    await expect(
      createBuilderApiClient(() => 'token').applyCommands(
        'bdoc_api',
        payload,
        'builder-bdoc_api-r0',
        'request-1',
      ),
    ).resolves.toMatchObject({
      revision: 1,
      etag: 'builder-bdoc_api-r1',
      requestId: 'req_commands',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/builder/documents/bdoc_api/commands',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(payload),
        headers: expect.objectContaining({
          Authorization: 'Bearer token',
          'Content-Type': 'application/json',
          'If-Match': '"builder-bdoc_api-r0"',
          'Idempotency-Key': 'request-1',
        }),
      }),
    )
  })

  it('lists templates with encoded filters and pagination', async () => {
    const body = {
      templates: [
        {
          id: 'btpl_api',
          templatePackageId: 'personal-site',
          kind: 'official',
          name: 'API',
          slug: 'api',
          status: 'published',
          currentVersionNumber: 1,
          createdAt: '2026-07-15T09:00:00Z',
          updatedAt: '2026-07-15T09:00:00Z',
        },
      ],
      nextCursor: 'next cursor',
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(body, { headers: { 'X-Request-ID': 'req_templates' } }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      createBuilderApiClient(() => 'token').listTemplates({
        kind: 'official',
        status: 'published',
        templatePackageId: 'personal-site',
        limit: 20,
        cursor: 'cursor value',
      }),
    ).resolves.toEqual({ ...body, requestId: 'req_templates' })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/builder/templates?kind=official&status=published&templatePackageId=personal-site&limit=20&cursor=cursor+value',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      }),
    )
  })

  it('clones a template without adding unsupported write headers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          project: {
            id: 'project_clone',
            name: 'Clone',
            status: 'draft',
            createdBy: 'actor_api',
            createdAt: '2026-07-15T09:00:00Z',
            updatedAt: '2026-07-15T09:00:00Z',
          },
          document: documentBody(),
        },
        {
          status: 201,
          headers: {
            ETag: '"builder-bdoc_api-r0"',
            'X-Request-ID': 'req_clone',
          },
        },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const payload: CloneTemplatePayload = {
      versionNumber: 1,
      projectName: 'Clone',
      projectDescription: 'Description',
    }

    await expect(
      createBuilderApiClient(() => 'token').cloneTemplate('btpl_api', payload),
    ).resolves.toMatchObject({
      document: {
        etag: 'builder-bdoc_api-r0',
        requestId: 'req_clone',
      },
      requestId: 'req_clone',
    })
    const init = fetchMock.mock.calls[0]![1] as RequestInit
    expect(fetchMock.mock.calls[0]![0]).toBe(
      '/api/builder/templates/btpl_api/clone',
    )
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify(payload) })
    expect(new Headers(init.headers).has('If-Match')).toBe(false)
    expect(new Headers(init.headers).has('Idempotency-Key')).toBe(false)
  })

  it('creates a version with If-Match and does not require a response ETag', async () => {
    const body = {
      id: 'bver_api',
      documentId: 'bdoc_api',
      versionNumber: 1,
      sourceRevision: 0,
      schemaVersion: 1,
      contentSha256: 'a'.repeat(64),
      createdAt: '2026-07-15T09:00:00Z',
      document: document(),
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(body, {
          status: 201,
          headers: { 'X-Request-ID': 'req_version' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const payload: CreateVersionPayload = {
      baseRevision: 0,
      label: 'Before edit',
      description: 'Snapshot',
    }

    await expect(
      createBuilderApiClient(() => 'token').createVersion(
        'bdoc_api',
        payload,
        '"builder-bdoc_api-r0"',
      ),
    ).resolves.toEqual({ ...body, requestId: 'req_version' })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/builder/documents/bdoc_api/versions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(payload),
        headers: expect.objectContaining({
          'If-Match': '"builder-bdoc_api-r0"',
        }),
      }),
    )
  })

  it('lists versions with encoded pagination', async () => {
    const body = { versions: [], nextCursor: 'next' }
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(body, { headers: { 'X-Request-ID': 'req_versions' } }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      createBuilderApiClient(() => 'token').listVersions('bdoc_api', {
        limit: 100,
        cursor: 'opaque/value',
      }),
    ).resolves.toEqual({ ...body, requestId: 'req_versions' })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/builder/documents/bdoc_api/versions?limit=100&cursor=opaque%2Fvalue',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('restores a version with If-Match and returns the next ETag', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        { ...documentBody(), revision: 2 },
        {
          headers: {
            ETag: '"builder-bdoc_api-r2"',
            'X-Request-ID': 'req_restore',
          },
        },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const payload: RestoreVersionPayload = { baseRevision: 1 }

    await expect(
      createBuilderApiClient(() => 'token').restoreVersion(
        'bdoc_api',
        'bver_api',
        payload,
        'builder-bdoc_api-r1',
      ),
    ).resolves.toMatchObject({
      revision: 2,
      etag: 'builder-bdoc_api-r2',
      requestId: 'req_restore',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/builder/documents/bdoc_api/versions/bver_api/restore',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(payload),
        headers: expect.objectContaining({
          'If-Match': '"builder-bdoc_api-r1"',
        }),
      }),
    )
  })

  it.each([
    ['applyCommands', 'commands'],
    ['cloneTemplate', 'clone'],
    ['restoreVersion', 'restore'],
  ])('rejects a missing ETag from %s', async (operation, requestId) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          operation === 'cloneTemplate'
            ? {
                project: {
                  id: 'project_clone',
                  name: 'Clone',
                  status: 'draft',
                  createdBy: 'actor_api',
                  createdAt: '2026-07-15T09:00:00Z',
                  updatedAt: '2026-07-15T09:00:00Z',
                },
                document: documentBody(),
              }
            : documentBody(),
          { headers: { 'X-Request-ID': `req_${requestId}` } },
        ),
      ),
    )
    const client = createBuilderApiClient(() => 'token')
    const call =
      operation === 'applyCommands'
        ? client.applyCommands(
            'bdoc_api',
            {
              baseRevision: 0,
              clientSessionId: 'session_api',
              commands: [{ type: 'ApplyTheme', themeId: 'theme-default' }],
            },
            'builder-bdoc_api-r0',
            'request-1',
          )
        : operation === 'cloneTemplate'
          ? client.cloneTemplate('btpl_api', {
              versionNumber: 1,
              projectName: 'Clone',
            })
          : client.restoreVersion(
              'bdoc_api',
              'bver_api',
              { baseRevision: 0 },
              'builder-bdoc_api-r0',
            )

    await expect(call).rejects.toMatchObject({
      status: 200,
      code: 'missing_etag',
      requestId: `req_${requestId}`,
    })
  })

  it('uses stable client metadata for malformed error responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<html>upstream failure</html>', {
          status: 502,
          headers: { 'X-Request-ID': 'req_bad_gateway' },
        }),
      ),
    )

    await expect(
      createBuilderApiClient(() => 'token').getDocument('bdoc_api'),
    ).rejects.toMatchObject({
      status: 502,
      code: 'invalid_error_response',
      message: 'Builder API returned an invalid error response.',
      requestId: 'req_bad_gateway',
    })
  })

  it('rejects a malformed success envelope with stable client metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({}, { headers: { 'X-Request-ID': 'req_malformed' } }),
      ),
    )

    await expect(
      createBuilderApiClient(() => 'token').getDocument('bdoc_api'),
    ).rejects.toMatchObject({
      status: 200,
      code: 'invalid_success_response',
      message: 'Builder API returned an invalid success response.',
      requestId: 'req_malformed',
    })
  })
})
