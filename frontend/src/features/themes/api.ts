/**
 * Theme Studio P0-3：/api/themes 客户端。
 *
 * 与 useApi 的通用 request 不同，这里保留后端错误体 {code, message} 中的 code
 * （theme_version_conflict / builtin_read_only / theme_forbidden 等），编辑器与
 * 面板需要按 code 分支处理，因此自带 ThemeApiError。
 */
import { apiPathSegment, type ApplicationRequestSource } from '../auth/session'
import type {
  ThemeCreatePayload,
  ThemeExportResponse,
  ThemeExportTarget,
  ThemeListScope,
  ThemePatchPayload,
  ThemeRecord,
  ThemeVersionRecord,
} from './types'

export class ThemeApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ThemeApiError'
    this.status = status
    this.code = code
  }
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function parseError(response: Response): Promise<ThemeApiError> {
  let code = ''
  let message = ''
  try {
    const body: unknown = await response.json()
    if (isRecord(body)) {
      if (typeof body.code === 'string') code = body.code
      if (typeof body.message === 'string') message = body.message
    }
  } catch {
    // 非 JSON 错误体（网关/代理错误等）按空 code 处理。
  }
  if (!message) message = `Theme request failed with status ${response.status}.`
  return new ThemeApiError(response.status, code, message)
}

async function parseJSON<T>(response: Response): Promise<T> {
  if (!response.ok) throw await parseError(response)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

function themePath(id: string, suffix = ''): string {
  return `/api/themes/${apiPathSegment(id)}${suffix}`
}

export interface ThemesApi {
  listThemes(scope?: ThemeListScope): Promise<ThemeRecord[]>
  getTheme(id: string): Promise<ThemeRecord>
  createTheme(payload: ThemeCreatePayload): Promise<ThemeRecord>
  patchTheme(id: string, payload: ThemePatchPayload): Promise<ThemeRecord>
  deleteTheme(id: string): Promise<void>
  exportTheme(id: string, target: ThemeExportTarget): Promise<ThemeExportResponse>
  getThemeVersions(id: string): Promise<ThemeVersionRecord[]>
}

export function createThemesApi(source: ApplicationRequestSource): ThemesApi {
  return {
    async listThemes(scope: ThemeListScope = 'all') {
      const response = await source.request(`/api/themes?scope=${scope}`, { method: 'GET' })
      return parseJSON<ThemeRecord[]>(response)
    },
    async getTheme(id: string) {
      const response = await source.request(themePath(id), { method: 'GET' })
      return parseJSON<ThemeRecord>(response)
    },
    async createTheme(payload: ThemeCreatePayload) {
      const response = await source.request('/api/themes', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(payload),
      })
      return parseJSON<ThemeRecord>(response)
    },
    async patchTheme(id: string, payload: ThemePatchPayload) {
      const response = await source.request(themePath(id), {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify(payload),
      })
      return parseJSON<ThemeRecord>(response)
    },
    async deleteTheme(id: string) {
      const response = await source.request(themePath(id), { method: 'DELETE' })
      return parseJSON<void>(response)
    },
    async exportTheme(id: string, target: ThemeExportTarget) {
      const response = await source.request(themePath(id, `/export?target=${target}`), { method: 'GET' })
      return parseJSON<ThemeExportResponse>(response)
    },
    async getThemeVersions(id: string) {
      const response = await source.request(themePath(id, '/versions'), { method: 'GET' })
      return parseJSON<ThemeVersionRecord[]>(response)
    },
  }
}
