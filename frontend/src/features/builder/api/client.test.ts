import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBuilderApiClient } from './client'
import { BuilderApiError } from './types'
import type {
  BuilderDocumentEnvelope,
  CloneTemplatePayload,
  CommandBatchPayload,
  CreateVersionPayload,
  RestoreVersionPayload,
  SavePersonalTemplatePayload,
} from './types'
import type { BuilderDocument } from '../core/types'
import { createBuilderFixture } from '../core/fixtures'

const cloneIdempotencyKey = 'clone-test-key'
const testRequestSource = {
  request: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}

function document(): BuilderDocument {
  return {
    ...createBuilderFixture(),
    id: 'bdoc_api',
    projectId: 'project_api',
    revision: 0,
  }
}

function documentBody(
  revision = 0,
): Omit<BuilderDocumentEnvelope, 'etag' | 'requestId'> {
  return {
    document: { ...document(), revision },
    revision,
    pageRevisions: Object.fromEntries(
      document().pages.map((page) => [page.id, revision]),
    ),
  }
}

function storedVersionBody() {
  return {
    id: 'bver_api',
    documentId: 'bdoc_api',
    versionNumber: 1,
    sourceRevision: 0,
    schemaVersion: 2,
    contentSha256: 'a'.repeat(64),
    createdAt: '2026-07-15T09:00:00Z',
    document: document(),
  }
}

function storedTemplateBody(overrides: Record<string, unknown> = {}) {
  return {
    template: {
      id: 'btpl_personal',
      templatePackageId: 'personal-site',
      templatePackageVersion: '1.0.0',
      ownerId: 'actor_api',
      kind: 'personal',
      name: '我的模板',
      slug: 'my-template',
      description: '个人模板',
      status: 'draft',
      currentVersionNumber: 1,
      createdAt: '2026-07-15T09:00:00Z',
      updatedAt: '2026-07-15T09:00:00Z',
    },
    id: 'btplv_personal',
    templateId: 'btpl_personal',
    templatePackageVersion: '1.0.0',
    versionNumber: 1,
    schemaVersion: 2,
    document: document(),
    contentSha256: 'b'.repeat(64),
    createdBy: 'actor_api',
    createdAt: '2026-07-15T09:00:00Z',
    ...overrides,
  }
}

function clonedDocumentBody() {
  const body = documentBody()
  return {
    ...body,
    document: { ...body.document, projectId: 'project_clone' },
  }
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
  it('uses the cookie-session request source while preserving Builder precondition headers', async () => {
    const request = vi.fn().mockResolvedValue(jsonResponse(documentBody(1), {
      headers: { ETag: '"builder-bdoc_api-r1"', 'X-Request-ID': 'req_cookie' },
    }))
    const client = createBuilderApiClient({ request })
    const payload: CommandBatchPayload = {
      baseRevision: 0,
      pageId: 'home',
      basePageRevision: 0,
      clientSessionId: 'session_api',
      commands: [{ type: 'ApplyTheme', themeId: 'theme-midnight' }],
    }

    await client.applyCommands('bdoc_api', payload, 'builder-bdoc_api-r0', 'command-key')

    const init = request.mock.calls[0]?.[1] as RequestInit
    expect(new Headers(init.headers).get('If-Match')).toBe('"builder-bdoc_api-r0"')
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('command-key')
    expect(new Headers(init.headers).has('Authorization')).toBe(false)
  })

  it('saves a personal template with the exact current precondition', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(storedTemplateBody(), {
      status: 201,
      headers: { 'X-Request-ID': 'req_personal' },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const payload: SavePersonalTemplatePayload = {
      name: '我的模板', slug: 'my-template', description: '个人模板', baseRevision: 0,
    }

    await expect(createBuilderApiClient(testRequestSource).savePersonalTemplate(
      'bdoc_api', payload, 'builder-bdoc_api-r0',
    )).resolves.toMatchObject({
      template: { kind: 'personal', ownerId: 'actor_api' },
      document: { id: 'bdoc_api', revision: 0 },
      requestId: 'req_personal',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/builder/documents/bdoc_api/templates',
      expect.objectContaining({
        method: 'POST', body: JSON.stringify(payload),
        headers: expect.objectContaining({ 'If-Match': '"builder-bdoc_api-r0"' }),
      }),
    )
  })

  it('rejects an official or wrong-source saved template response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(storedTemplateBody({
      template: { ...storedTemplateBody().template, kind: 'official', ownerId: undefined },
    }), { status: 201 })))
    await expect(createBuilderApiClient(testRequestSource).savePersonalTemplate(
      'bdoc_api', { name: 'Mine', slug: 'mine', baseRevision: 0 }, 'builder-bdoc_api-r0',
    )).rejects.toMatchObject({ code: 'invalid_success_response' })
  })

  it.each([
    [{ name: '', slug: 'mine', baseRevision: 0 }, 'builder-bdoc_api-r0'],
    [{ name: 'Mine', slug: 'Bad Slug', baseRevision: 0 }, 'builder-bdoc_api-r0'],
    [{ name: 'Mine', slug: 'mine', description: '界'.repeat(22_000), baseRevision: 0 }, 'builder-bdoc_api-r0'],
    [{ name: 'Mine', slug: 'mine', baseRevision: 0 }, 'builder-other-r0'],
  ])('rejects an invalid personal template request before fetch', async (payload, etag) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(createBuilderApiClient(testRequestSource).savePersonalTemplate(
      'bdoc_api', payload, etag,
    )).rejects.toBeInstanceOf(BuilderApiError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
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
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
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
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
    ).rejects.toMatchObject({
      status: 409,
      code: 'document_revision_conflict',
      requestId: 'req_conflict',
    })
  })

  it('posts commands with the exact precondition and idempotency headers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        documentBody(1),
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
      createBuilderApiClient(testRequestSource).applyCommands(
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
          templatePackageVersion: '1.0.0',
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
      createBuilderApiClient(testRequestSource).listTemplates({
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
        headers: expect.not.objectContaining({ Authorization: expect.anything() }),
      }),
    )
  })

  it('clones a template with exactly one idempotency header', async () => {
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
          document: clonedDocumentBody(),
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
      createBuilderApiClient(testRequestSource).cloneTemplate(
        'btpl_api',
        payload,
        'clone-request-1',
      ),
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
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe(
      'clone-request-1',
    )
    expect(
      [...new Headers(init.headers).keys()].filter(
        (header) => header === 'idempotency-key',
      ),
    ).toHaveLength(1)
  })

  it.each([
    undefined,
    '',
    'Upper',
    ' leading-space',
    'two values',
    'a'.repeat(191),
  ])('rejects invalid clone idempotency key %j before fetch', async (key) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      createBuilderApiClient(testRequestSource).cloneTemplate(
        'btpl_api',
        { versionNumber: 1, projectName: 'Clone' },
        key as string,
      ),
    ).rejects.toMatchObject({
      status: 0,
      code: 'invalid_idempotency_key',
      requestId: '',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts documented string boundaries in clone and document DTOs', async () => {
    const cloned = clonedDocumentBody()
    const page = cloned.document.pages[0]!
    cloned.document = {
      ...cloned.document,
      globalSettings: {
        ...cloned.document.globalSettings,
        defaultThemeId: '',
      },
      pages: [
        {
          ...page,
          key: '',
          root: {
            ...page.root,
            bindings: {
              ...page.root.bindings,
              emptySource: { sourceId: '', path: 'hero.title' },
            },
          },
        },
        ...cloned.document.pages.slice(1),
      ],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            project: {
              id: 'project_clone',
              name: 'Clone',
              status: 'draft',
              createdBy: 'builder.user@example.com',
              createdAt: '2026-07-15T09:00:00Z',
              updatedAt: '2026-07-15T09:00:00Z',
            },
            document: cloned,
          },
          {
            status: 201,
            headers: {
              ETag: '"builder-bdoc_api-r0"',
              'X-Request-ID': 'req_string_boundaries',
            },
          },
        ),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).cloneTemplate('btpl_api', {
        versionNumber: 1,
        projectName: 'Clone',
      }, cloneIdempotencyKey),
    ).resolves.toMatchObject({
      project: { createdBy: 'builder.user@example.com' },
      document: {
        document: {
          globalSettings: { defaultThemeId: '' },
          pages: [
            {
              key: '',
              root: {
                bindings: {
                  emptySource: { sourceId: '', path: 'hero.title' },
                },
              },
            },
          ],
        },
      },
      requestId: 'req_string_boundaries',
    })
  })

  it('accepts an empty effect ID in a complete document response', async () => {
    const body = documentBody()
    const page = body.document.pages[0]!
    body.document = {
      ...body.document,
      pages: [
        {
          ...page,
          root: {
            ...page.root,
            effects: [
              ...page.root.effects,
              { id: '', enabled: true, intensity: 'low', options: {} },
            ],
          },
        },
        ...body.document.pages.slice(1),
      ],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(body, {
          headers: {
            ETag: '"builder-bdoc_api-r0"',
            'X-Request-ID': 'req_empty_effect',
          },
        }),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
    ).resolves.toMatchObject({
      document: {
        pages: [
          {
            root: {
              effects: expect.arrayContaining([
                { id: '', enabled: true, intensity: 'low', options: {} },
              ]),
            },
          },
        ],
      },
      requestId: 'req_empty_effect',
    })
  })

  it('creates a version with If-Match and does not require a response ETag', async () => {
    const body = storedVersionBody()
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
      createBuilderApiClient(testRequestSource).createVersion(
        'bdoc_api',
        payload,
        'builder-bdoc_api-r0',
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
      createBuilderApiClient(testRequestSource).listVersions('bdoc_api', {
        limit: 100,
        cursor: 'opaque/value',
      }),
    ).resolves.toEqual({ ...body, requestId: 'req_versions' })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/builder/documents/bdoc_api/versions?limit=100&cursor=opaque%2Fvalue',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('reads the live version and publishes using the previously observed version as a precondition', async () => {
    const publication = { versionId: 'bver_current', versionNumber: 2 }
    const request = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ publication: null }))
      .mockResolvedValueOnce(jsonResponse({ publication }))
    const client = createBuilderApiClient({ request })
    await expect(client.getPublication('bdoc_api')).resolves.toBeNull()
    const payload = { versionId: publication.versionId, expectedVersionId: '' }
    await expect(client.publishVersion('bdoc_api', payload)).resolves.toEqual(publication)
    const path = '/api/builder/documents/bdoc_api/publication'
    expect(request).toHaveBeenNthCalledWith(1, path, expect.objectContaining({ method: 'GET' }))
    expect(request).toHaveBeenNthCalledWith(2, path, expect.objectContaining({ method: 'PUT', body: JSON.stringify(payload) }))
  })

  it('rejects omitted publication preconditions and mismatched or malformed results', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ publication: { versionId: 'other', versionNumber: 1 } }))
      .mockResolvedValueOnce(jsonResponse({ publication: { versionId: 'bad/id', versionNumber: 1 } }))
    const client = createBuilderApiClient({ request })
    await expect(client.publishVersion('bdoc_api', { versionId: 'bver_new' } as never))
      .rejects.toMatchObject({ code: 'invalid_request_body' })
    expect(request).not.toHaveBeenCalled()
    await expect(client.publishVersion('bdoc_api', { versionId: 'bver_new', expectedVersionId: 'bver_old' }))
      .rejects.toMatchObject({ code: 'invalid_success_response' })
    await expect(client.getPublication('bdoc_api')).rejects.toMatchObject({ code: 'invalid_success_response' })
  })

  it('restores a version with If-Match and returns the next ETag', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        documentBody(2),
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
      createBuilderApiClient(testRequestSource).restoreVersion(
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
                document: clonedDocumentBody(),
              }
            : documentBody(),
          { headers: { 'X-Request-ID': `req_${requestId}` } },
        ),
      ),
    )
    const client = createBuilderApiClient(testRequestSource)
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
            }, cloneIdempotencyKey)
          : client.restoreVersion(
              'bdoc_api',
              'bver_api',
              { baseRevision: 0 },
              'builder-bdoc_api-r0',
            )

    await expect(call).rejects.toMatchObject({
      status: 200,
      code: 'invalid_success_response',
      requestId: `req_${requestId}`,
    })
  })

  it.each([
    '',
    '"builder-bdoc_api-r0"',
    '""builder-bdoc_api-r0""',
    'builder-bdoc_api-r0"',
    'not-a-builder-etag',
  ])('rejects an invalid public request ETag %j before fetch', async (etag) => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(storedVersionBody(), {
        status: 201,
        headers: { 'X-Request-ID': 'req_should_not_run' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      createBuilderApiClient(testRequestSource).createVersion(
        'bdoc_api',
        { baseRevision: 0 },
        etag,
      ),
    ).rejects.toMatchObject({
      status: 0,
      code: 'invalid_etag',
      requestId: '',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['builder-bdoc_api-r0', 'unquoted'],
    ['""builder-bdoc_api-r0""', 'double quoted'],
    ['"not-a-builder-etag"', 'invalid syntax'],
    ['', 'missing'],
  ])('rejects a %s response ETag', async (etag) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(documentBody(), {
          headers: { ETag: etag, 'X-Request-ID': 'req_invalid_etag' },
        }),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
    ).rejects.toMatchObject({
      status: 200,
      code: 'invalid_success_response',
      requestId: 'req_invalid_etag',
    })
  })

  it('rejects a partial Builder document envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          { document: { id: 'bdoc_api' }, revision: 0, pageRevisions: {} },
          {
            headers: {
              ETag: '"builder-bdoc_api-r0"',
              'X-Request-ID': 'req_partial_document',
            },
          },
        ),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_partial_document',
    })
  })

  it('rejects a template page containing a malformed item', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          { templates: [null] },
          { headers: { 'X-Request-ID': 'req_partial_template' } },
        ),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).listTemplates(),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_partial_template',
    })
  })

  it('rejects a stored version missing required metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            id: 'bver_api',
            documentId: 'bdoc_api',
            sourceRevision: 0,
            document: document(),
          },
          { status: 201, headers: { 'X-Request-ID': 'req_partial_version' } },
        ),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).createVersion(
        'bdoc_api',
        { baseRevision: 0 },
        'builder-bdoc_api-r0',
      ),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_partial_version',
    })
  })

  it('rejects a version page containing a malformed item', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          { versions: [null] },
          { headers: { 'X-Request-ID': 'req_partial_versions' } },
        ),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).listVersions('bdoc_api'),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_partial_versions',
    })
  })

  it('rejects extra keys on a version page response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(
      { versions: [], unexpected: true },
      { headers: { 'X-Request-ID': 'req_version_page_extra' } },
    )))

    await expect(
      createBuilderApiClient(testRequestSource).listVersions('bdoc_api'),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_version_page_extra',
    })
  })

  it('rejects a summary item carrying the stored-version document field', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(
      { versions: [storedVersionBody()] },
      { headers: { 'X-Request-ID': 'req_version_summary_extra' } },
    )))

    await expect(
      createBuilderApiClient(testRequestSource).listVersions('bdoc_api'),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_version_summary_extra',
    })
  })

  it('rejects extra keys on a stored version response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(
      { ...storedVersionBody(), unexpected: true },
      { status: 201, headers: { 'X-Request-ID': 'req_stored_version_extra' } },
    )))

    await expect(
      createBuilderApiClient(testRequestSource).createVersion(
        'bdoc_api', { baseRevision: 0 }, 'builder-bdoc_api-r0',
      ),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_stored_version_extra',
    })
  })

  it('rejects a created version whose source revision differs from the request baseline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(
      {
        ...storedVersionBody(),
        sourceRevision: 1,
        document: { ...document(), revision: 1 },
      },
      { status: 201, headers: { 'X-Request-ID': 'req_version_source_mismatch' } },
    )))

    await expect(
      createBuilderApiClient(testRequestSource).createVersion(
        'bdoc_api', { baseRevision: 0 }, 'builder-bdoc_api-r0',
      ),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_version_source_mismatch',
    })
  })

  it.each([
    ['does not advance', 0],
    ['skips a revision', 2],
  ])('rejects a restore response that %s', async (_label, responseRevision) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(
      documentBody(responseRevision),
      {
        headers: {
          ETag: `"builder-bdoc_api-r${responseRevision}"`,
          'X-Request-ID': `req_restore_revision_${responseRevision}`,
        },
      },
    )))

    await expect(
      createBuilderApiClient(testRequestSource).restoreVersion(
        'bdoc_api', 'bver_api', { baseRevision: 0 }, 'builder-bdoc_api-r0',
      ),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: `req_restore_revision_${responseRevision}`,
    })
  })

  it('rejects a Builder document with malformed nested settings', async () => {
    const validDocument = document()
    const malformed = {
      ...validDocument,
      globalSettings: {
        ...validDocument.globalSettings,
        typography: { display: 'Inter', body: 'Inter' },
      },
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          { ...documentBody(), document: malformed },
          {
            headers: {
              ETag: '"builder-bdoc_api-r0"',
              'X-Request-ID': 'req_nested_document',
            },
          },
        ),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_nested_document',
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
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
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
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
    ).rejects.toMatchObject({
      status: 200,
      code: 'invalid_success_response',
      message: 'Builder API returned an invalid success response.',
      requestId: 'req_malformed',
    })
  })

  it('validates a JSON array above the V8 call argument limit', async () => {
    const body = documentBody()
    body.document = {
      ...body.document,
      dataSources: {
        ...body.document.dataSources,
        large: Array.from({ length: 125_001 }, () => null),
      },
    }
    expect(JSON.stringify(body).length).toBeLessThan(2 << 20)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(body, {
          headers: {
            ETag: '"builder-bdoc_api-r0"',
            'X-Request-ID': 'req_large_json',
          },
        }),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).getDocument('bdoc_api'),
    ).resolves.toMatchObject({ requestId: 'req_large_json' })
  })

  it('rejects a document response whose path ID differs from body and ETag', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(documentBody(), {
          headers: {
            ETag: '"builder-bdoc_api-r0"',
            'X-Request-ID': 'req_path_mismatch',
          },
        }),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).getDocument('bdoc_other'),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_path_mismatch',
    })
  })

  it('rejects an apply response whose ETag revision differs from the body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(documentBody(1), {
          headers: {
            ETag: '"builder-bdoc_api-r2"',
            'X-Request-ID': 'req_apply_mismatch',
          },
        }),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).applyCommands(
        'bdoc_api',
        {
          baseRevision: 0,
          clientSessionId: 'session_api',
          commands: [{ type: 'ApplyTheme', themeId: 'theme-default' }],
        },
        'builder-bdoc_api-r0',
        'request-1',
      ),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_apply_mismatch',
    })
  })

  it('rejects a restore response for a different path document', async () => {
    const body = documentBody(1)
    body.document = { ...body.document, id: 'bdoc_other' }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(body, {
          headers: {
            ETag: '"builder-bdoc_other-r1"',
            'X-Request-ID': 'req_restore_mismatch',
          },
        }),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).restoreVersion(
        'bdoc_api',
        'bver_api',
        { baseRevision: 0 },
        'builder-bdoc_api-r0',
      ),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_restore_mismatch',
    })
  })

  it('rejects a clone response whose ETag differs from its new document', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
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
            document: clonedDocumentBody(),
          },
          {
            status: 201,
            headers: {
              ETag: '"builder-bdoc_other-r0"',
              'X-Request-ID': 'req_clone_mismatch',
            },
          },
        ),
      ),
    )

    await expect(
      createBuilderApiClient(testRequestSource).cloneTemplate('btpl_api', {
        versionNumber: 1,
        projectName: 'Clone',
      }, cloneIdempotencyKey),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_clone_mismatch',
    })
  })

  it('rejects created and listed versions for another path document', async () => {
    const client = createBuilderApiClient(testRequestSource)
    const createFetch = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          ...storedVersionBody(),
          documentId: 'bdoc_other',
          document: { ...document(), id: 'bdoc_other' },
        },
        { status: 201, headers: { 'X-Request-ID': 'req_version_mismatch' } },
      ),
    )
    vi.stubGlobal('fetch', createFetch)
    await expect(
      client.createVersion(
        'bdoc_api',
        { baseRevision: 0 },
        'builder-bdoc_api-r0',
      ),
    ).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_version_mismatch',
    })

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            versions: [
              {
                ...storedVersionBody(),
                document: undefined,
                documentId: 'bdoc_other',
              },
            ],
          },
          { headers: { 'X-Request-ID': 'req_versions_mismatch' } },
        ),
      ),
    )
    await expect(client.listVersions('bdoc_api')).rejects.toMatchObject({
      code: 'invalid_success_response',
      requestId: 'req_versions_mismatch',
    })
  })

  it.each([
    ['applyCommands', 'builder-other-r0'],
    ['createVersion', 'builder-bdoc_api-r1'],
    ['restoreVersion', 'builder-bdoc_api-r1'],
  ])('rejects a mismatched %s request ETag before fetch', async (operation, etag) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const client = createBuilderApiClient(testRequestSource)
    const request =
      operation === 'applyCommands'
        ? client.applyCommands(
            'bdoc_api',
            {
              baseRevision: 0,
              clientSessionId: 'session_api',
              commands: [{ type: 'ApplyTheme', themeId: 'theme-default' }],
            },
            etag,
            'request-1',
          )
        : operation === 'createVersion'
          ? client.createVersion('bdoc_api', { baseRevision: 0 }, etag)
          : client.restoreVersion(
              'bdoc_api',
              'bver_api',
              { baseRevision: 0 },
              etag,
            )

    await expect(request).rejects.toMatchObject({
      status: 0,
      code: 'invalid_etag',
      requestId: '',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('classifies request body serialization failures and preserves cause', async () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const request = createBuilderApiClient(testRequestSource).applyCommands(
      'bdoc_api',
      {
        baseRevision: 0,
        clientSessionId: 'session_api',
        commands: [circular as never],
      },
      'builder-bdoc_api-r0',
      'request-1',
    )
    const error = await request.catch((cause: unknown) => cause)

    expect(error).toMatchObject({
      status: 0,
      code: 'invalid_request_body',
      requestId: '',
      cause: expect.any(TypeError),
    })
    expect((error as Error).message).not.toContain('secret-token')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    new TypeError('offline'),
    new DOMException('cancelled', 'AbortError'),
  ])('preserves fetch rejection cause %#', async (cause) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(cause))

    const error = await createBuilderApiClient(testRequestSource)
      .getDocument('bdoc_api')
      .catch((failure: unknown) => failure)

    expect(error).toMatchObject({
      status: 0,
      code: 'network_error',
      requestId: '',
      cause,
    })
    expect((error as Error).message).toBe('Builder API request failed.')
  })
})
