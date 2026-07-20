/**
 * Theme Studio P0-3：与 backend/cmd/server/themes_http.go 对齐的 API DTO 类型。
 * tokens 列承载 theme/v2 文档（见 backend/internal/generator/theme_v2.go）。
 */

export interface ThemeRecord {
  id: string
  ownerId: string
  name: string
  description: string
  mode: string
  visibility: string
  type: string
  tags: string[]
  tokens: unknown
  componentLibraries: string[]
  seedColor: string
  version: number
  parentId?: string
  createdAt: string
  updatedAt: string
  warnings?: string[]
}

export interface ThemeVersionRecord {
  id: string
  themeId: string
  version: number
  tokens: unknown
  createdBy: string
  createdAt: string
}

export type ThemeExportTarget =
  | 'css'
  | 'ts'
  | 'naive-ui'
  | 'element-plus'
  | 'arco-vue'
  | 'tdesign-vue'
  | 'ant-design-vue'

export interface ThemeExportResponse {
  id: string
  target: string
  fileName: string
  content: string
}

/**
 * 创建请求。parentId 存在时为克隆：name/tokens 等省略字段继承父主题，
 * 绝不能传空 tokens（{} 会被后端当作显式覆盖）。
 */
export interface ThemeCreatePayload {
  name?: string
  description?: string
  mode?: string
  visibility?: string
  tags?: string[]
  tokens?: unknown
  componentLibraries?: string[]
  seedColor?: string
  parentId?: string
}

export interface ThemePatchPayload {
  name?: string
  description?: string
  mode?: string
  visibility?: string
  tags?: string[]
  tokens?: unknown
  componentLibraries?: string[]
  seedColor?: string
  version?: number
}

export type ThemeListScope = 'all' | 'mine' | 'builtin'
