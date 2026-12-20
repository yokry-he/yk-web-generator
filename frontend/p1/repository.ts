import { authSession, apiPathSegment } from '../src/features/auth/session'
import { AuthApiError, fetchPublicSession } from '../src/features/auth/api'
import type { Project } from './studio'

export const accountMode = typeof document !== 'undefined' && document.documentElement.dataset.studio === 'account'
const endpoint = '/api/studio/projects'

export interface Snapshot {
  id: string
  revision: number
  updated: number
  document: Omit<Project, 'id' | 'updated' | 'lastOpen' | 'revision' | 'summaryOnly'>
}
export class ProjectError extends Error {}

export function signIn() {
  location.replace('/login?redirect=' + encodeURIComponent('/studio/' + location.hash))
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const owner = authSession.state.value.session?.user.id
  const headers = new Headers(init?.headers)
  if (owner) headers.set('X-Studio-Account', owner)
  const options = { ...init, headers, signal: AbortSignal.timeout(12000) }
  let response = await authSession.request(path, options)
  // 其他窗口恢复会话时会轮换 CSRF。只重发明确未执行的写入，不跨账号，不更改修订号。
  if (
    owner &&
    init?.method === 'PUT' &&
    response.status === 403 &&
    (await response.json().catch(() => null))?.code === 'csrf_rejected'
  ) {
    const refreshed = await fetchPublicSession(fetch, options.signal).catch((error) => {
      if (error instanceof AuthApiError && error.status === 401) throw new ProjectError('expired')
      throw error
    })
    if (refreshed.user.id !== owner || authSession.state.value.session?.user.id !== owner)
      throw new ProjectError('expired')
    authSession.accept(refreshed)
    response = await authSession.request(path, options)
  }
  if (!response.ok) {
    const codes: Record<number, string> = {
      401: 'expired',
      403: 'denied',
      404: 'unavailable',
      409: 'conflict',
      400: 'invalidProject',
      413: 'tooLarge',
      422: 'invalidProject',
    }
    throw new ProjectError(codes[response.status] || 'unavailable')
  }
  return response.json()
}

export function unpack(row: Snapshot, lastOpen = row.updated): Project {
  return { ...row.document, id: row.id, revision: row.revision, updated: row.updated, lastOpen }
}
export async function openAccount() {
  const account = await authSession.restore()
  if (!account) {
    signIn()
    return null
  }
  const result = await request<{ projects: Snapshot[] }>(endpoint)
  return { account, records: result.projects }
}
export async function fetchProject(project: Project) {
  const full = await request<Snapshot>(endpoint + '/' + apiPathSegment(project.id))
  return unpack(full, project.lastOpen)
}
// 与 Go 的 studioBodyLimit 同步。按实际 UTF-8 请求计量，不能用 JS 字符数估算中文内容。
const bodyLimit = 1 << 20
function serialize(project: Project) {
  const { id: _id, revision = 0, updated: _updated, lastOpen: _opened, ...document } = project
  const body = JSON.stringify({ revision, document })
  return { body, remaining: bodyLimit - new TextEncoder().encode(body).length }
}
export function uploadBudget(project: Project) {
  // 预留 JSON 分隔符、ID、布尔值和最多 80 个需转义的字符；素材正文是 ASCII。
  return Math.max(0, serialize(project).remaining - 768)
}
export async function writeProject(project: Project): Promise<Project> {
  if (project.summaryOnly) throw new ProjectError('invalidProject')
  const { id, lastOpen } = project
  const { body, remaining } = serialize(project)
  if (remaining < 0) throw new ProjectError('tooLarge')
  // 保存对象是完整版本；服务器校验修订号，遇到冲突保留编辑内容，不盲目重试。
  const result = await request<Snapshot>(endpoint + '/' + apiPathSegment(id), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
  return unpack(result, lastOpen)
}
export async function signOut() {
  await authSession.logout()
  signIn()
}
