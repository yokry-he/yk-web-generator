import { describe, it, expect, vi } from 'vitest'
import type { Project } from './studio'
import { uploadBudget, writeProject } from './repository'

const { send } = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('../src/features/auth/session', () => ({
  authSession: { state: { value: {} }, request: send },
  apiPathSegment: encodeURIComponent,
}))
vi.mock('../src/features/auth/api', () => ({}))

const project: Project = {
  id: 'test',
  revision: 1,
  name: '画册',
  kind: '品牌官网',
  cover: 'custom',
  goal: '发布',
  pages: ['首页'],
  roles: [],
  rules: '',
  data: [],
  favorite: false,
  archived: false,
  updated: 1,
  lastOpen: 1,
  version: 'v1',
}
describe('账号版请求体积', () => {
  it('按完整 UTF-8 字节而非 JS 长度计入上传预算，并排除本地字段', () => {
    const budget = uploadBudget(project)
    expect(uploadBudget({ ...project, goal: '发布中文' })).toBe(budget - 6)
    expect(uploadBudget({ ...project, id: 'x'.repeat(200), lastOpen: 123456 })).toBe(budget)
    expect(uploadBudget({ ...project, revision: 12 })).toBe(budget - 1)
  })
  it('刚好 1 MiB 可以发送，多出一个字节时在请求前拒绝', async () => {
    const { id, lastOpen, updated, revision, ...document } = project
    const available = (1 << 20) - new TextEncoder().encode(JSON.stringify({ revision, document })).length
    const full = { ...project, rules: 'x'.repeat(available) }
    send.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id, updated, revision: 2, document }),
    })
    expect((await writeProject(full)).lastOpen).toBe(lastOpen)
    expect(uploadBudget(full)).toBe(0)
    await expect(writeProject({ ...full, rules: full.rules + 'x' })).rejects.toThrow('tooLarge')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
