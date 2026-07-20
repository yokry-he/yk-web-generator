/**
 * Theme Studio P0-3：主题库 composable。
 *
 * - 首次成功拉取 /api/themes 后执行一次 localStorage → 服务器的迁移，再刷新列表；
 * - themeOptions 把记录映射为现有 ThemeOption 形状（tokens 拍平为 v1 键），
 *   供 GeneratorView 多选与工作区其他消费者零改动复用；
 * - clone/delete 后自动刷新。任何一步失败仅进入 error 状态，不影响本地回退数据源。
 */
import { computed, ref, type ComputedRef, type Ref } from 'vue'

import type { ThemeOption } from '../../types'
import type { ApplicationRequestSource } from '../auth/session'
import { createThemesApi, type ThemesApi } from './api'
import { migrateLegacyCustomThemes, type LegacyMigrationResult, type StorageLike } from './migrate'
import type { ThemeRecord } from './types'
import { themeOptionFromRecord } from './v2'

export type ThemeLibraryStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ThemeLibraryOption extends ThemeOption {
  ownerId: string
  visibility: string
  version: number
  parentId?: string
  updatedAt: string
}

export interface UseThemeLibraryOptions {
  source: ApplicationRequestSource
  storage?: StorageLike
  api?: ThemesApi
}

export interface ThemeLibrary {
  records: Ref<ThemeRecord[]>
  status: Ref<ThemeLibraryStatus>
  error: Ref<string>
  themeOptions: ComputedRef<ThemeLibraryOption[]>
  migration: Ref<LegacyMigrationResult | null>
  refresh: () => Promise<void>
  cloneTheme: (id: string) => Promise<ThemeRecord>
  deleteTheme: (id: string) => Promise<void>
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null
  } catch {
    return null
  }
}

export function useThemeLibrary(options: UseThemeLibraryOptions): ThemeLibrary {
  const api = options.api ?? createThemesApi(options.source)
  const records = ref<ThemeRecord[]>([])
  const status = ref<ThemeLibraryStatus>('idle')
  const error = ref('')
  const migration = ref<LegacyMigrationResult | null>(null)
  let migrationAttempted = false

  async function refresh(): Promise<void> {
    status.value = 'loading'
    error.value = ''
    try {
      records.value = await api.listThemes('all')
      status.value = 'ready'
    } catch (cause) {
      status.value = 'error'
      error.value = cause instanceof Error ? cause.message : 'Failed to load themes.'
      return
    }
    if (!migrationAttempted) {
      migrationAttempted = true
      const storage = options.storage ?? defaultStorage()
      if (storage) {
        try {
          const result = await migrateLegacyCustomThemes({
            storage,
            create: (payload) => api.createTheme(payload),
            existing: records.value,
          })
          migration.value = result
          if (result.migrated.length > 0) {
            records.value = await api.listThemes('all')
          }
        } catch {
          // 迁移失败不阻断主题库；localStorage 数据保留，下次加载重试。
          migrationAttempted = false
        }
      }
    }
  }

  async function cloneTheme(id: string): Promise<ThemeRecord> {
    // 克隆只传 parentId：name/tokens 等字段全部继承父主题（见 themes_http.go handleCreate）。
    const created = await api.createTheme({ parentId: id })
    await refresh()
    return created
  }

  async function deleteTheme(id: string): Promise<void> {
    await api.deleteTheme(id)
    await refresh()
  }

  const themeOptions = computed<ThemeLibraryOption[]>(() =>
    records.value.map((record) => {
      const option = themeOptionFromRecord(record)
      return {
        ...option,
        ownerId: record.ownerId,
        visibility: record.visibility,
        version: record.version,
        ...(record.parentId ? { parentId: record.parentId } : {}),
        updatedAt: record.updatedAt,
      }
    }),
  )

  return { records, status, error, themeOptions, migration, refresh, cloneTheme, deleteTheme }
}
