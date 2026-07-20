/**
 * Theme Studio P0-3：主题编辑器的状态与逻辑（视图无关，便于单测）。
 *
 * - 'new' 为创建模式：种子色 → buildColorThemeOption（v1 tokens）→ wrapV1TokensAsThemeV2 草稿；
 * - 其余 id 为编辑模式：GET 记录 → theme/v2 草稿；保存 PATCH 带 version 乐观锁，
 *   409 theme_version_conflict 进入 conflict 态，reload() 重置；
 * - 内置或他人主题只读，cloneAndEdit() 克隆副本后跳转编辑。
 */
import { computed, reactive, ref, type ComputedRef, type Ref } from 'vue'

import { buildColorThemeOption, contrastChecks, type ContrastCheck } from '../../theme/colorTheme'
import { ThemeApiError, type ThemesApi } from './api'
import type { ThemeExportResponse, ThemeExportTarget, ThemeRecord } from './types'
import {
  buildThemeV2Document,
  flattenThemeV2Tokens,
  parseThemeV2Document,
  wrapV1TokensAsThemeV2,
  THEME_V2_PRIMARY_STEPS,
  type ThemeV2Document,
} from './v2'

export const NEW_THEME_ROUTE_ID = 'new'

export type ThemeEditorStatus = 'loading' | 'ready' | 'error'

export const THEME_EXPORT_TARGETS: ThemeExportTarget[] = [
  'css',
  'ts',
  'naive-ui',
  'element-plus',
  'arco-vue',
  'tdesign-vue',
  'ant-design-vue',
]

/** 与后端 writer 的组件语义色默认值同版（generator.go 语义色 fallback）。 */
const SEMANTIC_COLOR_DEFAULTS: Record<string, string> = {
  success: '#16a34a',
  warning: '#d97706',
  info: '#0284c7',
  danger: '#b42318',
}

export interface ThemeEditorModelOptions {
  api: ThemesApi
  /** 路由 :id 参数（'new' 表示创建模式）。 */
  themeId: string
  /** 当前登录用户 id；匿名传 ''。 */
  currentUserId: string
  /** 保存/克隆后跳转（默认由视图注入 router.push/replace）。 */
  navigate: (path: string, options?: { replace?: boolean }) => void
  /** 创建模式的默认名称。 */
  defaultName?: string
  /** 创建模式的默认种子色。 */
  defaultSeedColor?: string
}

export interface ThemeEditorModel {
  status: Ref<ThemeEditorStatus>
  error: Ref<string>
  record: Ref<ThemeRecord | null>
  draft: Ref<ThemeV2Document | null>
  meta: { name: string; description: string; seedColor: string }
  warnings: Ref<string[]>
  conflict: Ref<boolean>
  saving: Ref<boolean>
  exporting: Ref<boolean>
  exportTarget: Ref<ThemeExportTarget>
  exportResult: Ref<ThemeExportResponse | null>
  isNew: ComputedRef<boolean>
  readonly: ComputedRef<boolean>
  dirty: ComputedRef<boolean>
  flatTokens: ComputedRef<Record<string, string>>
  scalePreview: ComputedRef<Array<{ step: string; value: string }>>
  previewColors: ComputedRef<Record<string, string>>
  previewLibraryId: ComputedRef<string>
  contrastResults: ComputedRef<ContrastCheck[]>
  load: () => Promise<void>
  open: (id: string) => Promise<void>
  reload: () => Promise<void>
  applySeedColor: (seedColor: string) => void
  setSemanticValue: (key: string, value: string) => void
  setPrimaryAnchor: (step: string, value: string) => void
  save: () => Promise<boolean>
  cloneAndEdit: () => Promise<void>
  runExport: () => Promise<void>
}

function snapshotOf(meta: { name: string; description: string }, draft: ThemeV2Document | null): string {
  return JSON.stringify({ name: meta.name, description: meta.description, tokens: draft ? buildThemeV2Document(draft) : null })
}

function draftFromSeed(seedColor: string, name: string): ThemeV2Document {
  const option = buildColorThemeOption({
    id: 'theme-editor-draft',
    label: name || 'Custom theme',
    seedColor,
    mode: 'soft',
    frontendStack: 'vue',
    componentLibrary: 'element-plus',
  })
  return wrapV1TokensAsThemeV2(option.tokens)
}

export function createThemeEditorModel(options: ThemeEditorModelOptions): ThemeEditorModel {
  // activeId 可变：新建保存成功后内部切换为编辑模式；open(id) 支持同实例切换主题。
  const activeId = ref(options.themeId)
  const isNew = computed(() => activeId.value === NEW_THEME_ROUTE_ID)
  const status = ref<ThemeEditorStatus>('loading')
  const error = ref('')
  const record = ref<ThemeRecord | null>(null)
  const draft = ref<ThemeV2Document | null>(null)
  const meta = reactive({
    name: options.defaultName ?? '',
    description: '',
    seedColor: options.defaultSeedColor ?? '#2563eb',
  })
  const warnings = ref<string[]>([])
  const conflict = ref(false)
  const saving = ref(false)
  const exporting = ref(false)
  const exportTarget = ref<ThemeExportTarget>('css')
  const exportResult = ref<ThemeExportResponse | null>(null)
  const savedSnapshot = ref('')

  const readonly = computed(() => {
    if (isNew.value) return false
    const current = record.value
    if (!current) return true
    if (current.type === 'builtin') return true
    return current.ownerId !== options.currentUserId
  })

  const dirty = computed(() => snapshotOf(meta, draft.value) !== savedSnapshot.value)

  const flatTokens = computed<Record<string, string>>(() => (draft.value ? flattenThemeV2Tokens(draft.value) : {}))

  const scalePreview = computed(() => {
    const tokens = flatTokens.value
    const scale = THEME_V2_PRIMARY_STEPS.map((step) => ({ step, value: tokens[`primary${step}`] ?? '' }))
    return scale.filter((entry) => entry.value)
  })

  const previewColors = computed<Record<string, string>>(() => {
    const tokens = flatTokens.value
    return {
      primary: tokens.accent ?? '#2563eb',
      primaryHover: tokens.accent2 ?? tokens.accent ?? '#2563eb',
      onPrimary: '#ffffff',
      bg: tokens.bg ?? '#ffffff',
      surface: tokens.surface ?? '#ffffff',
      text: tokens.ink ?? '#0f172a',
      muted: tokens.muted ?? '#475569',
      border: tokens.line ?? '#e2e8f0',
      success: tokens.success ?? SEMANTIC_COLOR_DEFAULTS.success,
      warning: tokens.warning ?? SEMANTIC_COLOR_DEFAULTS.warning,
      danger: tokens.danger ?? SEMANTIC_COLOR_DEFAULTS.danger,
      info: tokens.info ?? SEMANTIC_COLOR_DEFAULTS.info,
    }
  })

  const previewLibraryId = computed(() => record.value?.componentLibraries[0] ?? 'element-plus')

  const contrastResults = computed<ContrastCheck[]>(() =>
    contrastChecks({
      id: record.value?.id ?? 'draft',
      label: meta.name,
      description: meta.description,
      mode: record.value?.mode ?? 'light',
      type: record.value?.type ?? 'custom',
      tokens: { ...flatTokens.value, onPrimary: '#ffffff' },
      tags: [],
    }),
  )

  function acceptRecord(next: ThemeRecord): void {
    record.value = next
    meta.name = next.name
    meta.description = next.description
    if (next.seedColor) meta.seedColor = next.seedColor
    draft.value = parseThemeV2Document(next.tokens) ?? wrapV1TokensAsThemeV2({})
    warnings.value = [...(next.warnings ?? [])]
    conflict.value = false
    savedSnapshot.value = snapshotOf(meta, draft.value)
  }

  async function load(): Promise<void> {
    status.value = 'loading'
    error.value = ''
    if (isNew.value) {
      record.value = null
      draft.value = draftFromSeed(meta.seedColor, meta.name)
      warnings.value = []
      conflict.value = false
      savedSnapshot.value = snapshotOf(meta, draft.value)
      status.value = 'ready'
      return
    }
    try {
      acceptRecord(await options.api.getTheme(activeId.value))
      status.value = 'ready'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : 'Failed to load the theme.'
      status.value = 'error'
    }
  }

  /** 路由 id 变化时切换主题（同组件实例复用）；与当前 id 相同则不重复加载。 */
  async function open(id: string): Promise<void> {
    if (id === activeId.value) return
    activeId.value = id
    exportResult.value = null
    await load()
  }

  async function reload(): Promise<void> {
    conflict.value = false
    await load()
  }

  function applySeedColor(seedColor: string): void {
    if (readonly.value) return
    meta.seedColor = seedColor
    draft.value = draftFromSeed(seedColor, meta.name)
  }

  function setSemanticValue(key: string, value: string): void {
    if (readonly.value || !draft.value) return
    draft.value = {
      ...draft.value,
      semantic: { ...draft.value.semantic, light: { ...draft.value.semantic.light, [key]: value } },
    }
  }

  function setPrimaryAnchor(step: string, value: string): void {
    if (readonly.value || !draft.value) return
    draft.value = {
      ...draft.value,
      color: { ...draft.value.color, primary: { ...draft.value.color.primary, [step]: value } },
    }
  }

  async function save(): Promise<boolean> {
    if (saving.value || readonly.value || !draft.value) return false
    saving.value = true
    error.value = ''
    try {
      const tokens = buildThemeV2Document(draft.value)
      if (isNew.value) {
        const created = await options.api.createTheme({
          name: meta.name.trim(),
          description: meta.description.trim(),
          mode: 'light',
          visibility: 'private',
          tokens,
          seedColor: meta.seedColor,
        })
        // 先切换 activeId（isNew 翻转，后续保存走 PATCH），再接受记录与跳转。
        activeId.value = created.id
        acceptRecord(created)
        options.navigate(`/themes/${created.id}/edit`, { replace: true })
      } else {
        const current = record.value
        if (!current) return false
        const updated = await options.api.patchTheme(current.id, {
          name: meta.name.trim(),
          description: meta.description.trim(),
          tokens,
          seedColor: meta.seedColor,
          version: current.version,
        })
        acceptRecord(updated)
      }
      return true
    } catch (cause) {
      if (cause instanceof ThemeApiError && cause.code === 'theme_version_conflict') {
        conflict.value = true
      } else {
        error.value = cause instanceof Error ? cause.message : 'Failed to save the theme.'
      }
      return false
    } finally {
      saving.value = false
    }
  }

  async function cloneAndEdit(): Promise<void> {
    const current = record.value
    if (!current) return
    const created = await options.api.createTheme({ parentId: current.id })
    options.navigate(`/themes/${created.id}/edit`)
  }

  async function runExport(): Promise<void> {
    const current = record.value
    if (!current || exporting.value) return
    exporting.value = true
    error.value = ''
    try {
      exportResult.value = await options.api.exportTheme(current.id, exportTarget.value)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : 'Failed to export the theme.'
    } finally {
      exporting.value = false
    }
  }

  return {
    status,
    error,
    record,
    draft,
    meta,
    warnings,
    conflict,
    saving,
    exporting,
    exportTarget,
    exportResult,
    isNew,
    readonly,
    dirty,
    flatTokens,
    scalePreview,
    previewColors,
    previewLibraryId,
    contrastResults,
    load,
    open,
    reload,
    applySeedColor,
    setSemanticValue,
    setPrimaryAnchor,
    save,
    cloneAndEdit,
    runExport,
  }
}
