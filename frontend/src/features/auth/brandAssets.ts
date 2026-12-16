import catalog from '../../../../backend/internal/authn/login-themes.json'
import { defineLoginTheme, type LoginTheme, type LoginThemeMode } from './loginTheme'

export { loginThemeOverrides, loginThemeStyle } from './loginTheme'

// 项目受信任的 ID 由目录校验和发布接口的允许列表约束。
export type LoginVisualID = string

interface LoginThemeCopy { name: string; description: string }
export interface BuiltInLoginVisual extends LoginTheme {
  id: LoginVisualID
  accent: string
  accentStrong: string
  copy: { 'zh-CN': LoginThemeCopy; [locale: string]: LoginThemeCopy | undefined }
  width: 1536
  height: 1024
  focus: { x: number; y: number }
  sources: { webp: string; jpeg: string }
  fallback: string
}

export function loginThemeCopy(visual: BuiltInLoginVisual, locale: string) {
  return visual.copy[locale] ?? visual.copy['zh-CN']
}

function responsiveSource(id: LoginVisualID, extension: 'webp' | 'jpg') {
  return [640, 1024, 1536]
    .map((width) => `/auth-brand/v1/${id}-${width}.${extension} ${width}w`)
    .join(', ')
}

export const defaultLoginVisual = catalog.defaultId
export const builtInLoginVisuals: readonly BuiltInLoginVisual[] = Object.freeze(catalog.themes.map(entry => {
  const { id, focus, copy } = entry
  const theme = defineLoginTheme(entry.mode as LoginThemeMode, entry.tokens)
  return {
    id, focus, copy, ...theme,
    accent: theme.tokens.accent, accentStrong: theme.tokens.accentHover,
    width: 1536 as const, height: 1024 as const,
    sources: { webp: responsiveSource(id, 'webp'), jpeg: responsiveSource(id, 'jpg') },
    fallback: `/auth-brand/v1/${id}-1536.jpg`,
  }
}))
