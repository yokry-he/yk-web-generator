import { describe, expect, it, vi } from 'vitest'

import { useApi } from './useApi'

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
})
