/**
 * Theme Studio P0-3：把 localStorage 里的 v1 自定义主题（yk-generator-custom-themes）
 * 迁移为服务器端 theme/v2 记录。
 *
 * 去重策略：双边都归一为「v1 → theme/v2 包装文档」后做 name+canonical JSON 的
 * FNV-1a hash；与服务器已有记录（含上次运行迁移过的）及本批次已迁移主题比对。
 * 幂等：每次运行都重新拉取服务器列表计算 hash，无需额外 marker。
 *
 * 失败语义：任何一条 create 失败或 localStorage 解析失败都保留原数据不清除；
 * 只有全部处理完且零失败时才 removeItem。
 */
import type { ThemeOption } from '../../types'
import type { ThemeCreatePayload, ThemeRecord } from './types'
import { parseThemeV2Document, themeContentHash, wrapV1TokensAsThemeV2, type ThemeV2Document } from './v2'

export const LEGACY_CUSTOM_THEMES_STORAGE_KEY = 'yk-generator-custom-themes'

export interface StorageLike {
  getItem(key: string): string | null
  removeItem(key: string): void
}

export interface MigrationFailure {
  id: string
  name: string
  reason: string
}

export interface LegacyMigrationResult {
  migrated: ThemeRecord[]
  skippedDuplicates: string[]
  failed: MigrationFailure[]
  cleared: boolean
}

interface MigrateOptions {
  storage: StorageLike
  create: (payload: ThemeCreatePayload) => Promise<ThemeRecord>
  existing: ThemeRecord[]
  storageKey?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringMap(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string')
}

/** 归一 tokens 供去重 hash：v2 文档直接用，v1 map 先包装，其余原样。 */
function normalizeTokensForHash(tokens: unknown): unknown {
  const document = parseThemeV2Document(tokens)
  if (document) return document
  if (isStringMap(tokens)) return wrapV1TokensAsThemeV2(tokens)
  return tokens
}

function existingHashSet(records: ThemeRecord[]): Set<string> {
  const hashes = new Set<string>()
  for (const record of records) {
    hashes.add(themeContentHash(record.name, normalizeTokensForHash(record.tokens)))
  }
  return hashes
}

function legacyPayload(theme: ThemeOption, tokensV2: ThemeV2Document): ThemeCreatePayload {
  return {
    name: theme.label?.trim() || 'Migrated theme',
    description: theme.description ?? '',
    mode: theme.mode ?? 'soft',
    visibility: 'private',
    tags: Array.isArray(theme.tags) ? [...theme.tags] : [],
    tokens: tokensV2,
    componentLibraries: Array.isArray(theme.componentLibraries)
      ? [...theme.componentLibraries]
      : theme.componentLibrary
        ? [theme.componentLibrary]
        : [],
    ...(theme.seedColor ? { seedColor: theme.seedColor } : {}),
  }
}

/**
 * 执行迁移。storage 必须可读写；create 抛错计入 failed 并继续后续条目。
 */
export async function migrateLegacyCustomThemes(options: MigrateOptions): Promise<LegacyMigrationResult> {
  const { storage, create, existing } = options
  const storageKey = options.storageKey ?? LEGACY_CUSTOM_THEMES_STORAGE_KEY
  const result: LegacyMigrationResult = { migrated: [], skippedDuplicates: [], failed: [], cleared: false }

  const raw = storage.getItem(storageKey)
  if (!raw || !raw.trim()) {
    result.cleared = false
    return result
  }

  let legacyThemes: ThemeOption[]
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('legacy custom themes must be an array')
    legacyThemes = parsed.filter(isRecord) as unknown as ThemeOption[]
  } catch (error) {
    result.failed.push({
      id: '',
      name: '',
      reason: error instanceof Error ? error.message : 'Failed to parse legacy custom themes.',
    })
    return result
  }

  const hashes = existingHashSet(existing)
  for (const theme of legacyThemes) {
    const name = theme.label?.trim() || 'Migrated theme'
    const tokens = isStringMap(theme.tokens) ? theme.tokens : {}
    const tokensV2 = wrapV1TokensAsThemeV2(tokens)
    const hash = themeContentHash(name, tokensV2)
    if (hashes.has(hash)) {
      result.skippedDuplicates.push(name)
      continue
    }
    try {
      const created = await create(legacyPayload(theme, tokensV2))
      result.migrated.push(created)
      hashes.add(hash)
    } catch (error) {
      result.failed.push({
        id: theme.id ?? '',
        name,
        reason: error instanceof Error ? error.message : 'Failed to create theme.',
      })
    }
  }

  if (result.failed.length === 0) {
    storage.removeItem(storageKey)
    result.cleared = true
  }
  return result
}
