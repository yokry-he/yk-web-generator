import { expect, it, vi } from 'vitest'
import { fetchProject, fetchRevision, fetchRevisions, writeProject } from '../repository'
import type { Project } from '../studio'

const { send, state } = vi.hoisted(() => ({
  send: vi.fn(),
  state: { value: { session: { user: { id: 'reader' } } } },
}))
vi.mock('../../src/features/auth/session', () => ({
  authSession: { state, request: send },
  apiPathSegment: encodeURIComponent,
}))

const row = { id: 'p-1', updated: 101, revision: 2, document: { name: '画册' } }
const base = '/api/studio/projects/p-1'

it('请求发出后会话已切换时丢弃原账号的快照', async () => {
  send.mockResolvedValueOnce(Response.json(row))
  const pending = fetchRevision(row.id, 2)
  state.value.session.user.id = 'another'
  try {
    await expect(pending).rejects.toThrow('expired')
  } finally {
    state.value.session.user.id = 'reader'
  }
})

it('按账号读取修订和详情，列表忽略其他字段并按最新排序', async () => {
  send.mockResolvedValueOnce(Response.json({ revisions: [{ revision: 1, updated: 100 }, row] }))
  send.mockResolvedValueOnce(Response.json(row))
  expect(await fetchRevisions(row.id)).toEqual([{ revision: 2, updated: 101 }, { revision: 1, updated: 100 }])
  expect(await fetchRevision(row.id, 2)).toMatchObject({ name: '画册', id: row.id, revision: 2 })
  expect(send.mock.calls.map(([url]) => url)).toEqual([base + '/revisions', base + '/revisions/2'])
  for (const [, options] of send.mock.calls) expect(options.headers.get('X-Studio-Account')).toBe('reader')
})

it('拒绝非法修订、错误的项目和无效的历史列表', async () => {
  await expect(fetchRevision(row.id, 0)).rejects.toThrow('invalidProject')
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValueOnce(Response.json(row)).mockResolvedValueOnce(Response.json(row))
    .mockResolvedValueOnce(Response.json(row)).mockResolvedValueOnce(Response.json({ revisions: [null] }))
  await expect(fetchRevision('other', 2)).rejects.toThrow('invalidProject')
  await expect(fetchRevision(row.id, 3)).rejects.toThrow('invalidProject')
  await expect(fetchProject({ id: 'other' } as Project)).rejects.toThrow('invalidProject')
  await expect(fetchRevisions(row.id)).rejects.toThrow('invalidProject')
})

it('写入不透传历史元数据；冲突与权限错误均不重试', async () => {
  send.mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  const draft = { id: row.id, revision: 8, updated: 123, name: '画册', owner: '历史字段', history: [1] }
  await expect(writeProject(draft as unknown as Project)).rejects.toThrow('conflict')
  const [url, options] = send.mock.calls[0]
  expect(url).toBe(base)
  expect(options.method).toBe('PUT')
  expect(JSON.parse(options.body)).toEqual({ revision: 8, document: { name: '画册' } })
  await expect(fetchRevisions(row.id)).rejects.toThrow('denied')
  expect(send).toHaveBeenCalledTimes(2)
})
