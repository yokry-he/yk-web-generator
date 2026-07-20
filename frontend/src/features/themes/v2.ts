import type { ThemeOption } from '../../types'
import type { ThemeRecord } from './types'

/**
 * theme/v2 文档助手：与 backend/internal/generator/theme_v2.go 保持同一契约。
 * - 12 个 v1 语义键进入 semantic.light；
 * - color.primary 承载 50-950 的显式覆盖（950 仅允许显式存在）；
 * - 拍平规则与后端 FlattenThemeV2Tokens 一致：12 键原样、primary 色阶先由
 *   accent 派生再按显式覆盖修正、color.semantic 的扩展语义色一并展开。
 */

export const THEME_V2_SCHEMA = 'theme/v2'

export const THEME_V2_SEMANTIC_KEYS = [
  'bg',
  'surface',
  'ink',
  'muted',
  'line',
  'accent',
  'accent2',
  'focus',
  'danger',
  'radius',
  'shadow',
  'fontBody',
] as const

export const THEME_V2_COLOR_KEYS = [
  'bg',
  'surface',
  'ink',
  'muted',
  'line',
  'accent',
  'accent2',
  'focus',
  'danger',
] as const

export const THEME_V2_PRIMARY_STEPS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'] as const

export interface ThemeV2Document {
  schema: string
  color: {
    primary: Record<string, string>
    neutral: Record<string, string>
    semantic: Record<string, string>
  }
  semantic: {
    light: Record<string, string>
    dark?: Record<string, string>
  }
  typography?: {
    fontBody?: string
    fontDisplay?: string
    scaleRatio?: number
  }
  space?: { unit?: number }
  radius?: Record<string, string>
  elevation?: Record<string, string>
  motion?: {
    durationFast?: string
    durationBase?: string
    easing?: string
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const result: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') result[key] = entry
  }
  return result
}

/** 宽容解析 theme/v2 文档；结构不符时返回 null（调用方按纯 v1 处理）。 */
export function parseThemeV2Document(raw: unknown): ThemeV2Document | null {
  if (!isRecord(raw) || raw.schema !== THEME_V2_SCHEMA) return null
  const color = isRecord(raw.color) ? raw.color : {}
  const semantic = isRecord(raw.semantic) ? raw.semantic : {}
  const light = stringMap(semantic.light)
  if (!Object.keys(light).length) return null
  const typography = isRecord(raw.typography) ? raw.typography : undefined
  const space = isRecord(raw.space) ? raw.space : undefined
  const motion = isRecord(raw.motion) ? raw.motion : undefined
  return {
    schema: THEME_V2_SCHEMA,
    color: {
      primary: stringMap(color.primary),
      neutral: stringMap(color.neutral),
      semantic: stringMap(color.semantic),
    },
    semantic: {
      light,
      ...(isRecord(semantic.dark) ? { dark: stringMap(semantic.dark) } : {}),
    },
    ...(typography
      ? {
          typography: {
            ...(typeof typography.fontBody === 'string' ? { fontBody: typography.fontBody } : {}),
            ...(typeof typography.fontDisplay === 'string' ? { fontDisplay: typography.fontDisplay } : {}),
            ...(typeof typography.scaleRatio === 'number' ? { scaleRatio: typography.scaleRatio } : {}),
          },
        }
      : {}),
    ...(space ? { space: { ...(typeof space.unit === 'number' ? { unit: space.unit } : {}) } } : {}),
    ...(isRecord(raw.radius) ? { radius: stringMap(raw.radius) } : {}),
    ...(isRecord(raw.elevation) ? { elevation: stringMap(raw.elevation) } : {}),
    ...(motion
      ? {
          motion: {
            ...(typeof motion.durationFast === 'string' ? { durationFast: motion.durationFast } : {}),
            ...(typeof motion.durationBase === 'string' ? { durationBase: motion.durationBase } : {}),
            ...(typeof motion.easing === 'string' ? { easing: motion.easing } : {}),
          },
        }
      : {}),
  }
}

/** v1 tokens → theme/v2 文档（后端 ThemeV2DocumentFromV1Tokens 的前端镜像）。 */
export function wrapV1TokensAsThemeV2(tokens: Record<string, string>): ThemeV2Document {
  const light: Record<string, string> = {}
  for (const key of THEME_V2_SEMANTIC_KEYS) {
    const value = tokens[key]?.trim()
    if (value) light[key] = value
  }
  const primary: Record<string, string> = {}
  for (const [key, value] of Object.entries(tokens)) {
    if (!key.startsWith('primary')) continue
    const step = key.slice('primary'.length)
    if ((THEME_V2_PRIMARY_STEPS as readonly string[]).includes(step) && value.trim()) {
      primary[step] = value.trim()
    }
  }
  return {
    schema: THEME_V2_SCHEMA,
    color: { primary, neutral: {}, semantic: {} },
    semantic: { light },
  }
}

type Rgb = { r: number; g: number; b: number }

function parseHexColor(value: string): Rgb | null {
  let hex = value.trim().replace(/^#/, '')
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null
  const parsed = Number.parseInt(hex, 16)
  return { r: (parsed >> 16) & 0xff, g: (parsed >> 8) & 0xff, b: parsed & 0xff }
}

function rgbToHex(rgb: Rgb): string {
  const to = (n: number) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, '0')
  return `#${to(rgb.r)}${to(rgb.g)}${to(rgb.b)}`
}

/** 解析并归一为小写 hex；非法输入返回 null。 */
function normalizeHexColor(value: string): string | null {
  const parsed = parseHexColor(value)
  return parsed ? rgbToHex(parsed) : null
}

function mixChannel(channel: number, target: number, ratio: number): number {
  return Math.min(255, Math.max(0, Math.round(channel * (1 - ratio) + target * ratio)))
}

function mixHex(value: string, target: Rgb, ratio: number): string {
  const parsed = parseHexColor(value)
  if (!parsed) return value
  return rgbToHex({ r: mixChannel(parsed.r, target.r, ratio), g: mixChannel(parsed.g, target.g, ratio), b: mixChannel(parsed.b, target.b, ratio) })
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 }
const BLACK: Rgb = { r: 0, g: 0, b: 0 }

/** 与后端 derivePrimaryScale 相同的 accent → 50..900 混合比例。 */
export function derivePrimaryScale(accent: string): Record<string, string> {
  return {
    '50': mixHex(accent, WHITE, 0.93),
    '100': mixHex(accent, WHITE, 0.85),
    '200': mixHex(accent, WHITE, 0.7),
    '300': mixHex(accent, WHITE, 0.5),
    '400': mixHex(accent, WHITE, 0.25),
    '500': normalizeHexColor(accent) ?? accent,
    '600': mixHex(accent, BLACK, 0.15),
    '700': mixHex(accent, BLACK, 0.3),
    '800': mixHex(accent, BLACK, 0.45),
    '900': mixHex(accent, BLACK, 0.6),
  }
}

/** 拍平 theme/v2 → v1 键（后端 FlattenThemeV2Tokens 的前端镜像）。 */
export function flattenThemeV2Tokens(document: ThemeV2Document): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const key of THEME_V2_SEMANTIC_KEYS) {
    const value = document.semantic.light[key]?.trim()
    if (value) tokens[key] = value
  }
  const scale = derivePrimaryScale(tokens.accent ?? '')
  for (const [step, value] of Object.entries(scale)) {
    tokens[`primary${step}`] = value
  }
  for (const [step, value] of Object.entries(document.color.primary)) {
    if (!(THEME_V2_PRIMARY_STEPS as readonly string[]).includes(step)) continue
    const normalized = normalizeHexColor(value)
    if (normalized) tokens[`primary${step}`] = normalized
  }
  for (const [key, value] of Object.entries(document.color.semantic)) {
    if ((THEME_V2_COLOR_KEYS as readonly string[]).includes(key)) continue
    if (key === 'radius' || key === 'shadow' || key === 'fontBody') continue
    const normalized = normalizeHexColor(value)
    if (normalized) tokens[key] = normalized
  }
  return tokens
}

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** 稳定的 FNV-1a 内容 hash：name + 规范化后的 tokens JSON，用于迁移去重。 */
export function themeContentHash(name: string, tokens: unknown): string {
  const canonical = `${name.trim()}\n${canonicalize(tokens)}`
  let hash = 0x811c9dc5
  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= canonical.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** API 记录 → 前端 v1 形状的 ThemeOption（tokens 拍平、保留 v2 文档引用）。 */
export function themeOptionFromRecord(record: ThemeRecord): ThemeOption & { tokensV2: ThemeV2Document | null } {
  const document = parseThemeV2Document(record.tokens)
  return {
    id: record.id,
    label: record.name,
    description: record.description,
    mode: record.mode,
    type: record.type,
    ...(record.seedColor ? { seedColor: record.seedColor } : {}),
    componentLibrary: record.componentLibraries[0],
    componentLibraries: [...record.componentLibraries],
    tokens: document ? flattenThemeV2Tokens(document) : {},
    tags: [...record.tags],
    tokensV2: document,
  }
}

/** 从 theme/v2 文档提取编辑草稿；非 v2 输入返回 null。 */
export function themeV2DraftFromTokens(raw: unknown): ThemeV2Document | null {
  return parseThemeV2Document(raw)
}

/** 序列化草稿为标准 theme/v2 文档对象（key 顺序稳定，便于测试断言）。 */
export function buildThemeV2Document(draft: ThemeV2Document): ThemeV2Document {
  return {
    schema: THEME_V2_SCHEMA,
    color: {
      primary: { ...draft.color.primary },
      neutral: { ...draft.color.neutral },
      semantic: { ...draft.color.semantic },
    },
    semantic: {
      light: { ...draft.semantic.light },
      ...(draft.semantic.dark ? { dark: { ...draft.semantic.dark } } : {}),
    },
    ...(draft.typography ? { typography: { ...draft.typography } } : {}),
    ...(draft.space ? { space: { ...draft.space } } : {}),
    ...(draft.radius ? { radius: { ...draft.radius } } : {}),
    ...(draft.elevation ? { elevation: { ...draft.elevation } } : {}),
    ...(draft.motion ? { motion: { ...draft.motion } } : {}),
  }
}
