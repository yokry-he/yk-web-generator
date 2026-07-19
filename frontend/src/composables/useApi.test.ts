import { describe, expect, it, vi } from 'vitest'

import { QualityGateError, useApi } from './useApi'
import { apiPathSegment } from '../features/auth/session'

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
}

describe('workspace API transport', () => {
  it('routes reads and mutations through the cookie-session request source without Bearer', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ id: 'blueprint-1' }))
    const api = useApi({ request })

    await api.getProjects()
    await api.generateProject({ name: 'Test' } as never)

    expect(request).toHaveBeenNthCalledWith(1, '/api/projects', undefined)
    expect(request).toHaveBeenNthCalledWith(2, '/api/projects/generate', expect.objectContaining({ method: 'POST' }))
    for (const [, init] of request.mock.calls) {
      expect(new Headers(init?.headers).has('Authorization')).toBe(false)
    }
  })

  it('uses the same authenticated transport for blob and text responses', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(new Response('logs'))
      .mockResolvedValueOnce(new Response(new Blob(['zip'])))
    const api = useApi({ request })

    await expect(api.getJobLogs('job-1')).resolves.toBe('logs')
    await expect(api.packageProject({ name: 'Test' } as never)).resolves.toBeInstanceOf(Blob)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it.each([
    '',
    '.',
    '..',
    'project/id',
    'project\\id',
    'project%2Fid',
    'project.id',
    '_project',
    '-project',
    '项目',
    'a'.repeat(65),
  ])('rejects invalid API path segment %j', (value) => {
    expect(() => apiPathSegment(value)).toThrow('valid API path segment')
  })

  it('keeps the shared 64-character repository ID contract', () => {
    const value = `A_${'a'.repeat(61)}-`
    expect(value).toHaveLength(64)
    expect(apiPathSegment(value)).toBe(value)
  })

  it('rejects every invalid dynamic path ID synchronously before transport', () => {
    const request = vi.fn((_path: string, _init?: RequestInit) => new Promise<Response>(() => undefined))
    const api = useApi({ request })
    const operations = [
      (id: string) => api.getProjectBlueprint(id),
      (id: string) => api.getProjectArtifacts(id),
      (id: string) => api.startProjectPreview(id),
      (id: string) => api.deployProject(id, 'target-1'),
      (id: string) => api.stopPreview(id),
      (id: string) => api.stopDeployment(id),
      (id: string) => api.getJobLogs(id),
    ]

    for (const operation of operations) {
      for (const invalidID of ['..', 'bad/id', 'bad\\id', 'bad%2Fid', 'bad.id']) {
        expect(() => operation(invalidID)).toThrow('valid API path segment')
      }
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('preserves legal dynamic IDs in every workspace API path', () => {
    const request = vi.fn((_path: string, _init?: RequestInit) => new Promise<Response>(() => undefined))
    const api = useApi({ request })

    api.getProjectBlueprint('project_1')
    api.getProjectArtifacts('project_1')
    api.startProjectPreview('project_1')
    api.deployProject('project_1', 'target-1')
    api.stopPreview('preview-session-1')
    api.stopDeployment('run_1')
    api.getJobLogs('job-1')

    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/api/projects/project_1/blueprint',
      '/api/projects/project_1/artifacts',
      '/api/projects/project_1/preview',
      '/api/projects/project_1/deployments',
      '/api/preview-sessions/preview-session-1/stop',
      '/api/deployment-runs/run_1/stop',
      '/api/jobs/job-1/logs',
    ])
  })
})

describe('quality gate mutation contract', () => {
  it('omits the force flag on the first write attempt', async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => jsonResponse({ path: '/tmp/out' }))
    const api = useApi({ request })

    await api.writeProject({ name: 'Test' } as never)

    const [, init] = request.mock.calls[0]
    expect(JSON.parse(String(init?.body))).not.toHaveProperty('force')
  })

  it('marks forced retries in the write payload', async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => jsonResponse({ path: '/tmp/out' }))
    const api = useApi({ request })

    await api.writeProject({ name: 'Test' } as never, { force: true })

    const [, init] = request.mock.calls[0]
    expect(JSON.parse(String(init?.body))).toMatchObject({ name: 'Test', force: true })
  })

  it('marks forced retries in the package payload', async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => new Response(new Blob(['zip'])))
    const api = useApi({ request })

    await api.packageProject({ name: 'Test' } as never, { force: true })

    const [, init] = request.mock.calls[0]
    expect(JSON.parse(String(init?.body))).toMatchObject({ name: 'Test', force: true })
  })

  it('raises QualityGateError with the backend checks on a 409 quality_gate response', async () => {
    const checks = [{ id: 'lint', severity: 'error', message: 'lint failed' }]
    const request = vi.fn(async (_path: string, _init?: RequestInit) =>
      jsonResponse(
        { error: 'quality_gate', message: 'Quality checks failed.', checks },
        { status: 409 },
      ),
    )
    const api = useApi({ request })

    const failure = await api.writeProject({ name: 'Test' } as never).catch((err: unknown) => err)

    expect(failure).toBeInstanceOf(QualityGateError)
    expect((failure as QualityGateError).checks).toEqual(checks)
    expect((failure as QualityGateError).message).toBe('Quality checks failed.')
  })

  it('raises QualityGateError from the package endpoint as well', async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) =>
      jsonResponse({ error: 'quality_gate', checks: [] }, { status: 409 }),
    )
    const api = useApi({ request })

    await expect(api.packageProject({ name: 'Test' } as never)).rejects.toBeInstanceOf(QualityGateError)
  })

  it('keeps ordinary error responses as plain errors with the backend message', async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => jsonResponse({ message: 'boom' }, { status: 500 }))
    const api = useApi({ request })

    await expect(api.writeProject({ name: 'Test' } as never)).rejects.toThrow('boom')
  })

  it('falls back to a generic message when the error body is not JSON', async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => new Response('nope', { status: 500 }))
    const api = useApi({ request })

    await expect(api.getProjects()).rejects.toThrow('Request failed.')
  })
})
