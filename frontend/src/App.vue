<script setup lang="ts">
import { computed, onMounted, reactive, ref, watchEffect } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { useApi } from './composables/useApi'
import { formatMessage, languages, messages } from './i18n'
import type {
  AssetSchema,
  AuditEvent,
  Blueprint,
  DeploymentRun,
  DeployTarget,
  GenerationRecord,
  PlatformRole,
  PlatformSession,
  PlatformUser,
  PreviewSession,
  ProjectArtifactsResponse,
  ProjectRecord,
  ProjectRequest,
  StackCatalog,
  TemplateScanResponse,
  ThemeOption,
} from './types'
import type { LanguageId, MessageKey } from './i18n'

type ThemeId = 'mist' | 'sage' | 'sky' | 'lilac' | 'rose' | 'sand'
type PopoverId = 'language' | 'theme'
type ViewId = 'generator' | 'projects' | 'templates' | 'themes' | 'presets' | 'deployment' | 'runs' | 'settings'

const api = useApi()

const catalog = ref<StackCatalog | null>(null)
const assetSchema = ref<AssetSchema | null>(null)
const blueprint = ref<Blueprint | null>(null)
const platformSession = ref<PlatformSession | null>(null)
const platformUsers = ref<PlatformUser[]>([])
const platformRoles = ref<PlatformRole[]>([])
const auditEvents = ref<AuditEvent[]>([])
const projectRecords = ref<ProjectRecord[]>([])
const projectArtifacts = ref<ProjectArtifactsResponse | null>(null)
const previewSession = ref<PreviewSession | null>(null)
const previewLogs = ref('')
const deployTargets = ref<DeployTarget[]>([])
const deploymentRuns = ref<DeploymentRun[]>([])
const deploymentRun = ref<DeploymentRun | null>(null)
const deploymentLogs = ref('')
const selectedDeployProjectId = ref('')
const selectedDeployTargetId = ref('local-static')
const activeProjectId = ref('')
const isPreviewing = ref(false)
const isDeploying = ref(false)
const isLoading = ref(false)
const error = ref('')
const liveMessage = ref('')
const migrationMessage = ref('')
const deploymentMessage = ref('')
const authMessage = ref('')
const openPopover = ref<PopoverId | null>(null)
const activeView = ref<ViewId>('generator')
const generationRecords = ref<GenerationRecord[]>([])
const scanResult = ref<TemplateScanResponse | null>(null)
const isMigrating = ref(false)
const isAuthLoading = ref(false)
const scanSample = ref(`<template>
  <h1>{{ title }}</h1>
  <p>$M{brand.headline}</p>
  <button>$M{brand.primaryCta}</button>
</template>`)

const savedRequests = useLocalStorage<ProjectRequest[]>('yk-generator-requests', [])
const platformToken = useLocalStorage('yk-platform-token', '')
const activeTheme = useLocalStorage<ThemeId>('yk-generator-theme', 'mist')
const activeLanguage = useLocalStorage<LanguageId>('yk-generator-language', 'zh-CN')
const customThemes = useLocalStorage<ThemeOption[]>('yk-generator-custom-themes', [])

const themes: Array<{
  id: ThemeId
  name: string
  tone: string
  swatch: string
}> = [
  { id: 'mist', name: 'Mist', tone: 'Slate', swatch: '#64748b' },
  { id: 'sage', name: 'Sage', tone: 'Green', swatch: '#52796f' },
  { id: 'sky', name: 'Sky', tone: 'Blue', swatch: '#2563eb' },
  { id: 'lilac', name: 'Lilac', tone: 'Violet', swatch: '#7c3aed' },
  { id: 'rose', name: 'Rose', tone: 'Rose', swatch: '#be3455' },
  { id: 'sand', name: 'Sand', tone: 'Amber', swatch: '#b45309' },
]

const localizedCopy: Record<LanguageId, Record<string, string>> = {
  'zh-CN': {
    'theme.mist.name': '薄雾',
    'theme.mist.tone': '石板灰',
    'theme.sage.name': '鼠尾草',
    'theme.sage.tone': '绿色',
    'theme.sky.name': '天空',
    'theme.sky.tone': '蓝色',
    'theme.lilac.name': '丁香',
    'theme.lilac.tone': '紫色',
    'theme.rose.name': '玫瑰',
    'theme.rose.tone': '玫瑰红',
    'theme.sand.name': '沙丘',
    'theme.sand.tone': '琥珀色',
    'theme.mist.description': '适合安静工具型产品的中性浅色主题。',
    'theme.sage.description': '适合稳定工作台的柔和绿色主题。',
    'theme.sky.description': '适合 SaaS 和工具产品的清爽蓝色主题。',
    'theme.rose.description': '适合内容型页面的暖玫瑰浅色主题。',
    'theme.sand.description': '适合落地页和品牌页面的暖琥珀浅色主题。',
    'themeType.built-in': '内置',
    'themeType.custom': '自定义',
    'status.published': '已发布',
    'status.draft': '草稿',
    'status.completed': '已完成',
    'status.active': '可用',
    'status.planned': '规划中',
    'status.running': '运行中',
    'status.stopped': '已停止',
    'deployTarget.local-static.label': '本地静态',
    'deployTarget.local-docker.label': '本地 Docker',
    'deployTarget.ssh.label': 'SSH 服务器',
    'risk.low': '低风险',
    'risk.medium': '中风险',
    'risk.high': '高风险',
    'source.built-in': '内置模板包',
    'quality.macro-render.label': '变量渲染',
    'quality.file-count.label': '生成文件',
    'quality.theme-selection.label': '主题选择',
    'quality.variables.label': '变量覆盖',
    'qualityStatus.pass': '通过',
    'qualityStatus.warn': '提醒',
    'qualityStatus.fail': '失败',
    'mode.generate': '生成',
    'mode.download': '下载',
    'mode.local': '本地写入',
    'language.zh-CN.label': '中文',
    'language.en.label': '英文',
    'language.ja.label': '日语',
    'template.official-site.label': '官网',
    'template.official-site.description': '包含首屏、内容区和转化动作的品牌官网。',
    'template.personal-homepage.label': '个人主页',
    'template.personal-homepage.description': '包含个人简介、作品和联系方式的作品集主页。',
    'template.admin-system.label': '后台管理系统',
    'template.admin-system.description': '包含数据看板、表格、筛选和设置页的管理后台。',
    'template.tool-site.label': '工具网站',
    'template.tool-site.description': '围绕输入、输出和历史记录构建的专注型工具界面。',
    'template.fun-site.label': '趣味网站',
    'template.fun-site.description': '适合轻量互动实验和分享玩法的趣味页面。',
    'preset.theme-switch.label': '主题切换',
    'preset.theme-switch.preview': '增加右上角主题控制和 CSS 变量。',
    'preset.i18n.label': '语言切换',
    'preset.i18n.preview': '增加中文、英文、日语界面切换。',
    'preset.responsive-nav.label': '响应式导航',
    'preset.responsive-nav.preview': '桌面导航在移动端折叠为紧凑布局。',
    'preset.auth-shell.label': '登录外壳',
    'preset.auth-shell.preview': '增加登录状态、受保护页面和账号入口。',
    'preset.data-table.label': '数据表格',
    'preset.data-table.preview': '增加表头操作、筛选和空状态。',
    'preset.analytics-cards.label': '指标卡片',
    'preset.analytics-cards.preview': '增加 KPI 卡片和趋势摘要。',
    'feature.auth.label': '登录认证',
    'feature.dashboard.label': '数据看板',
    'feature.api-client.label': '接口客户端',
    'feature.admin.label': '管理设置',
    'feature.docs.label': '文档',
    'feature.auth.description': '登录、会话处理和按角色展示导航。',
    'feature.dashboard.description': '运营概览、指标和最近活动。',
    'feature.api-client.description': '类型化前端请求和错误处理。',
    'feature.admin.description': '设置、用户管理和审计友好的操作。',
    'feature.docs.description': '生成项目说明和接口文档。',
    'stack.vue.description': 'Composition API、TypeScript、Vite、VueUse。',
    'stack.react.description': '基于 TypeScript 的组件化单页应用。',
    'stack.go.description': '快速、清晰的 Go 标准库 API 服务。',
    'stack.python.description': '适合数据密集型应用的 FastAPI 服务。',
    'stack.java.description': '适合企业流程的 Spring Boot 后端。',
    'variable.brand.name.label': '品牌名称',
    'variable.brand.headline.label': '主标题',
    'variable.brand.tagline.label': '副标题',
    'variable.brand.primaryCta.label': '主按钮文案',
    'variable.brand.contactEmail.label': '联系邮箱',
    'designMode.operational': '运营型',
    'designMode.minimal': '极简型',
    'designMode.expressive': '表现型',
    'delivery.download': '下载安装包',
    'delivery.local': '写入本地目录',
    'preview.Hero': '首屏',
    'preview.Highlights': '亮点',
    'preview.Contact': '联系',
    'preview.Dashboard': '看板',
    'preview.Records': '记录',
    'preview.Settings': '设置',
    'preview.Input': '输入',
    'preview.Output': '输出',
    'preview.History': '历史',
    'preview.Profile': '简介',
    'preview.Work': '作品',
    'preview.Play': '玩法',
    'preview.Variants': '变体',
    'preview.Share': '分享',
    'access.public': '公开',
    'access.member': '成员',
    'access.admin': '管理员',
    'file.README.md': '运行说明和项目约定。',
    'file.frontend/package.json': '生成后的前端依赖清单。',
    'file.frontend/index.html': '前端 HTML 入口。',
    'file.frontend/src/main.ts': '前端启动入口。',
    'file.frontend/src/main.tsx': '前端启动入口。',
    'file.backend/cmd/server/main.go': '后端入口和 HTTP API。',
    'file.frontend/src/App.vue': '生成后的模板应用入口。',
    'file.frontend/src/App.tsx': '生成后的模板应用入口。',
    'file.frontend/src/styles.css': '主题和预设样式。',
    'file.frontend/src/presets.ts': '已启用的功能预设元数据。',
    'file.frontend/src/composables/useApi.ts': '类型化接口请求工具。',
    'file.docs/API.md': '生成后的接口文档。',
    'module.project-intake.name': '需求输入',
    'module.blueprint-engine.name': '蓝图引擎',
    'module.preview-workbench.name': '预览工作台',
    'module.typed-api-client.name': '类型化接口客户端',
    'module.identity.name': '身份模块',
  },
  en: {
    'themeType.built-in': 'Built-in',
    'themeType.custom': 'Custom',
    'status.published': 'Published',
    'status.draft': 'Draft',
    'status.completed': 'Completed',
    'risk.low': 'Low risk',
    'risk.medium': 'Medium risk',
    'risk.high': 'High risk',
    'source.built-in': 'Built-in pack',
    'quality.macro-render.label': 'Macro render',
    'quality.file-count.label': 'Generated files',
    'quality.theme-selection.label': 'Theme selection',
    'status.active': 'Active',
    'status.planned': 'Planned',
    'status.running': 'Running',
    'status.stopped': 'Stopped',
    'deployTarget.local-static.label': 'Local static',
    'deployTarget.local-docker.label': 'Local Docker',
    'deployTarget.ssh.label': 'SSH server',
    'quality.variables.label': 'Variable coverage',
    'qualityStatus.pass': 'Pass',
    'qualityStatus.warn': 'Warn',
    'qualityStatus.fail': 'Fail',
    'mode.generate': 'Generate',
    'mode.download': 'Download',
    'mode.local': 'Local write',
  },
  ja: {
    'theme.mist.description': '落ち着いたツール向けのニュートラルなライトテーマ。',
    'theme.sage.description': '安定したワークスペース向けの柔らかなグリーンテーマ。',
    'theme.sky.description': 'SaaS やツール向けの明るいブルーテーマ。',
    'theme.rose.description': 'コンテンツページ向けの暖かいローズテーマ。',
    'theme.sand.description': 'ランディングページ向けの暖かいアンバーテーマ。',
    'themeType.built-in': '組み込み',
    'themeType.custom': 'カスタム',
    'status.published': '公開済み',
    'status.draft': '下書き',
    'status.completed': '完了',
    'risk.low': '低リスク',
    'risk.medium': '中リスク',
    'risk.high': '高リスク',
    'source.built-in': '組み込みパック',
    'quality.macro-render.label': '変数展開',
    'quality.file-count.label': '生成ファイル',
    'quality.theme-selection.label': 'テーマ選択',
    'status.active': '利用可能',
    'status.planned': '計画中',
    'status.running': '実行中',
    'status.stopped': '停止済み',
    'deployTarget.local-static.label': 'ローカル静的',
    'deployTarget.local-docker.label': 'ローカル Docker',
    'deployTarget.ssh.label': 'SSH サーバー',
    'quality.variables.label': '変数カバレッジ',
    'qualityStatus.pass': '合格',
    'qualityStatus.warn': '警告',
    'qualityStatus.fail': '失敗',
    'mode.generate': '生成',
    'mode.download': 'ダウンロード',
    'mode.local': 'ローカル書き込み',
    'template.official-site.label': '公式サイト',
    'template.personal-homepage.label': '個人ホームページ',
    'template.admin-system.label': '管理システム',
    'template.tool-site.label': 'ツールサイト',
    'template.fun-site.label': '楽しいサイト',
  },
}

const form = reactive<ProjectRequest>({
  name: 'ops-portal',
  description: '面向内部运营团队的客户项目管理系统',
  frontend: 'vue',
  backend: 'go',
  features: ['dashboard', 'api-client'],
  designMode: 'operational',
  template: 'official-site',
  industryPack: '',
  presets: ['theme-switch', 'i18n', 'responsive-nav'],
  themeIds: ['sky'],
  customThemes: [],
  variables: {
    'brand.name': '有空工作室',
    'brand.headline': '更快生成可落地的网页项目',
    'brand.tagline': '带有合理默认值的模板化项目生成器。',
    'brand.primaryCta': '开始使用',
    'brand.contactEmail': 'hello@example.com',
  },
  deliveryMode: 'download',
  targetDir: 'generated/ops-portal',
})

const customThemeForm = reactive({
  id: 'custom-brand',
  label: 'Custom Brand',
  accent: '#2563eb',
  bg: '#f7f9fc',
  surface: '#ffffff',
  ink: '#172033',
})

const authForm = reactive({
  email: 'admin@example.local',
  password: '',
})

const selectedFeatureText = computed(() => {
  if (!form.features.length) return t('noneSelected')
  return form.features.map((feature) => lc(`feature.${feature}.label`, feature)).join(', ')
})

const selectedPresetText = computed(() => {
  if (!form.presets.length) return t('noneSelected')
  return form.presets.map((preset) => lc(`preset.${preset}.label`, preset)).join(', ')
})

const activeThemeName = computed(() => {
  return lc(`theme.${activeTheme.value}.name`, themes.find((theme) => theme.id === activeTheme.value)?.name ?? 'Mist')
})

const activeLanguageOption = computed(() => {
  return languages.find((language) => language.id === activeLanguage.value) ?? languages[0]
})

const catalogThemes = computed(() => catalog.value?.themes ?? [])
const availableThemes = computed(() => [...catalogThemes.value, ...customThemes.value])
const activeTemplate = computed(() => {
  return catalog.value?.templates.find((template) => template.id === form.template) ?? catalog.value?.templates[0]
})
const templateFamilies = computed(() => catalog.value?.templateFamilies ?? [])
const industryPacks = computed(() => catalog.value?.industryPacks ?? [])
const templateFamilyById = computed(() => {
  return new Map(templateFamilies.value.map((family) => [family.id, family]))
})
const selectedTemplateFamily = computed(() => {
  if (!activeTemplate.value) return null
  return templateFamilyById.value.get(activeTemplate.value.familyId) ?? null
})
const selectedIndustryPack = computed(() => {
  if (!form.industryPack) return null
  return industryPacks.value.find((pack) => pack.id === form.industryPack) ?? null
})
const selectedThemeText = computed(() => {
  if (!form.themeIds.length) return t('noneSelected')
  return form.themeIds
    .map((themeId) => availableThemes.value.find((theme) => theme.id === themeId)?.label ?? themeId)
    .join(', ')
})
const selectedTemplateVariableText = computed(() => {
  if (!activeTemplate.value?.variables.length) return t('noneSelected')
  return activeTemplate.value.variables.join(', ')
})
const templateGovernanceStats = computed(() => {
  if (!activeTemplate.value) {
    return { requiredFiles: '0', optionalFiles: '0', compatibility: '-', industries: '-' }
  }
  const requiredFiles = activeTemplate.value.files.filter((file) => file.required).length
  const optionalFiles = activeTemplate.value.files.length - requiredFiles
  return {
    requiredFiles: String(requiredFiles),
    optionalFiles: String(optionalFiles),
    compatibility: activeTemplate.value.compatibility.join(' / '),
    industries: activeTemplate.value.compatibleIndustries.join(' / '),
  }
})
const generationStats = computed(() => {
  const totalFiles = generationRecords.value.reduce((sum, record) => sum + record.fileCount, 0)
  return {
    runs: String(generationRecords.value.length),
    files: String(totalFiles),
  }
})
const projectStats = computed(() => {
  const totalFiles = projectRecords.value.reduce((sum, record) => sum + record.fileCount, 0)
  return {
    projects: String(projectRecords.value.length),
    files: String(totalFiles),
  }
})
const platformStats = computed(() => ({
  users: String(platformUsers.value.length),
  roles: String(platformRoles.value.length),
  permissions: String(platformSession.value?.permissions.length ?? 0),
  audits: String(auditEvents.value.length),
}))

const canGenerate = computed(() => form.name.trim().length > 0 && !isLoading.value)
const generatedJson = computed(() => {
  if (!blueprint.value) return ''
  return JSON.stringify(blueprint.value, null, 2)
})

watchEffect(() => {
  document.documentElement.lang = activeLanguageOption.value.htmlLang
})

watchEffect(() => {
  if (!form.industryPack || !activeTemplate.value) return
  if (!isIndustryCompatible(form.industryPack)) {
    form.industryPack = ''
  }
})

onMounted(async () => {
  try {
    const [stackCatalog, schema] = await Promise.all([api.getStacks(), api.getAssetSchema()])
    catalog.value = stackCatalog
    assetSchema.value = schema
    for (const variable of catalog.value.variables) {
      form.variables[variable.key] ??= variable.value
    }
    await Promise.all([refreshGenerationRecords(), refreshProjects(), refreshDeploymentConsole(), restorePlatformSession()])
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('loadStacksError')
  }
})

function t(key: MessageKey, values?: Record<string, string>) {
  return formatMessage(messages[activeLanguage.value][key], values)
}

function lc(key: string, fallback: string) {
  return localizedCopy[activeLanguage.value][key] ?? fallback
}

function localizeExact(value: string) {
  if (activeLanguage.value !== 'zh-CN') return value
  if (value.startsWith('Provide a ready-to-run ') && blueprint.value) {
    return `提供可直接运行的${lc(`template.${blueprint.value.template.id}.label`, blueprint.value.template.label)}项目结构。`
  }
  const exact: Record<string, string> = {
    'Project overview and primary workspace entry.': '项目概览和主要工作台入口。',
    'Project requirements, stack choices, and generation review.': '项目需求、技术栈选择和生成结果确认。',
    'Official homepage and hero.': '官网首页和首屏内容。',
    'Brand story and proof points.': '品牌故事和信任背书。',
    'Lead capture and contact details.': '线索收集和联系方式。',
    'Personal introduction and featured work.': '个人介绍和精选作品。',
    'Portfolio projects and case studies.': '作品项目和案例研究。',
    'Contact and social links.': '联系方式和社交链接。',
    'Dashboard overview.': '看板概览。',
    'Data table and management actions.': '数据表格和管理操作。',
    'Workspace configuration.': '工作区配置。',
    'Tool input and output workspace.': '工具输入和输出工作区。',
    'Recent tool runs and saved outputs.': '最近运行记录和已保存输出。',
    'Interactive playful experience.': '互动趣味体验。',
    'Saved variants and shareable results.': '保存的变体和可分享结果。',
    'Metrics, recent generated projects, and operational status.': '指标、最近生成项目和运行状态。',
    'Users, templates, permissions, and audit settings.': '用户、模板、权限和审计设置。',
    'Generated implementation notes and API references.': '生成后的实现说明和接口参考。',
    'Capture requirements and normalize stack decisions.': '收集需求并规范化技术栈决策。',
    'Convert intent into routes, modules, files, and next actions.': '将意图转换为路由、模块、文件和下一步动作。',
    'Review template output before exporting or scaffolding.': '导出或脚手架生成前检查模板输出。',
    'Protect generated projects and personalize saved work.': '保护生成项目并个性化已保存内容。',
    'Keep frontend requests typed and predictable.': '保持前端请求类型化且行为可预期。',
    'Run instructions and project conventions.': '运行说明和项目约定。',
    'Generated frontend package manifest.': '生成后的前端依赖清单。',
    'Frontend HTML entry.': '前端 HTML 入口。',
    'Frontend bootstrap entry.': '前端启动入口。',
    'Backend entrypoint and HTTP API.': '后端入口和 HTTP API。',
    'Generated template application entry.': '生成后的模板应用入口。',
    'Theme and preset styling.': '主题和预设样式。',
    'Enabled feature preset metadata.': '已启用的功能预设元数据。',
    'Typed API request helper.': '类型化接口请求工具。',
    'Generated API endpoint documentation.': '生成后的接口文档。',
    'Frontend package manifest.': '前端依赖清单。',
    'Selected theme CSS tokens.': '已选择主题的 CSS 令牌。',
    'Selected theme metadata.': '已选择主题的元数据。',
    'Management table module.': '管理表格模块。',
    'Workspace settings module.': '工作区设置模块。',
    'Tool run history module.': '工具运行历史模块。',
    'Landing page sections.': '落地页内容区块。',
    'Backend entrypoint and health API.': '后端入口和健康检查接口。',
    'Template is ready for commercial generation.': '模板已准备好用于商用生成。',
    'Template is not published yet.': '模板尚未发布。',
    'Review route map and remove screens that do not support the core generation workflow.': '检查路由图，移除不服务于核心生成流程的页面。',
    'Add template packs for common Vue project types.': '为常见 Vue 项目类型添加模板包。',
    'Add template packs for common React project types.': '为常见 React 项目类型添加模板包。',
    'Persist generated blueprints from the Go API.': '持久化 Go API 生成的项目蓝图。',
    'Persist generated blueprints from the Python API.': '持久化 Python API 生成的项目蓝图。',
    'Persist generated blueprints from the Java API.': '持久化 Java API 生成的项目蓝图。',
    'Use one h1 per view and landmark regions for navigation, main content, and complementary panels.': '每个视图使用一个 h1，并为导航、主内容和辅助面板设置地标区域。',
    'Keep all generator controls keyboard reachable with visible focus states.': '确保所有生成器控件可通过键盘访问，并具备清晰焦点状态。',
    'Attach validation errors to form fields and announce generation status updates.': '将校验错误关联到表单字段，并播报生成状态更新。',
    'Maintain AA contrast for text and UI component boundaries.': '保持文本和 UI 边界达到 AA 对比度。',
    'Operational workspace: dense, calm layout optimized for repeated project generation and comparison.': '运营型工作台：信息密度高、视觉克制，适合重复生成和对比项目。',
    'Minimal workspace: restrained surfaces, compact controls, and typography-led hierarchy.': '极简型工作台：克制界面、紧凑控件，并用排版建立层级。',
    'Expressive workspace: higher contrast accents and a stronger preview reveal for creative teams.': '表现型工作台：更强的强调色和预览展示，适合创意团队。',
    'All generator macros were rendered.': '所有生成变量已完成渲染。',
    'Required variables are present.': '必填变量均已提供。',
  }
  const filesMatch = value.match(/^(\d+) files planned\.$/)
  if (filesMatch) return `计划生成 ${filesMatch[1]} 个文件。`
  const themesMatch = value.match(/^(\d+) theme\(s\) selected\.$/)
  if (themesMatch) return `已选择 ${themesMatch[1]} 个主题。`
  return exact[value] ?? value
}

function localizedModuleName(name: string) {
  if (activeLanguage.value === 'zh-CN' && name.endsWith('-template') && blueprint.value) {
    return `${lc(`template.${blueprint.value.template.id}.label`, blueprint.value.template.label)}模板`
  }
  return lc(`module.${name}.name`, name)
}

function localizedSummary(value: string) {
  if (!blueprint.value || activeLanguage.value !== 'zh-CN') return value
  return `${form.description || form.variables['brand.tagline']}，使用 ${labelStack(blueprint.value.stack.frontend)} 前端、${labelStack(blueprint.value.stack.backend)} 后端和 ${lc(`template.${blueprint.value.template.id}.label`, blueprint.value.template.label)} 模板。`
}

function familyLabel(familyId: string) {
  const family = templateFamilyById.value.get(familyId)
  return family ? `${family.category} · ${family.label}` : familyId
}

function isIndustryCompatible(industryId: string) {
  if (!activeTemplate.value) return true
  return activeTemplate.value.compatibleIndustries.includes(industryId)
}

function listPreview(items: string[], limit = 4) {
  if (!items.length) return t('noneSelected')
  const visible = items.slice(0, limit).join(' / ')
  const extra = items.length - limit
  return extra > 0 ? `${visible} +${extra}` : visible
}

function labelStack(id: string) {
  const labels: Record<string, string> = {
    vue: 'Vue',
    react: 'React',
    go: 'Go',
    python: 'Python',
    java: 'Java',
  }
  return labels[id] ?? id
}

function toggleFeature(featureId: string) {
  if (form.features.includes(featureId)) {
    form.features = form.features.filter((item) => item !== featureId)
    return
  }
  form.features = [...form.features, featureId]
}

function togglePreset(presetId: string) {
  if (form.presets.includes(presetId)) {
    form.presets = form.presets.filter((item) => item !== presetId)
    return
  }
  form.presets = [...form.presets, presetId]
}

function toggleProjectTheme(themeId: string) {
  if (form.themeIds.includes(themeId)) {
    form.themeIds = form.themeIds.filter((item) => item !== themeId)
    return
  }
  form.themeIds = [...form.themeIds, themeId]
}

function applyTemplate(templateId: string) {
  form.template = templateId
  activeView.value = 'generator'
  liveMessage.value = t('templateApplied')
}

function toggleManagedPreset(presetId: string) {
  togglePreset(presetId)
  liveMessage.value = form.presets.includes(presetId) ? t('presetEnabled') : t('presetDisabled')
}

function toggleManagedTheme(themeId: string) {
  const wasSelected = form.themeIds.includes(themeId)
  toggleProjectTheme(themeId)
  liveMessage.value = wasSelected ? t('themeRemovedFromProject') : t('themeAddedToProject')
}

function addCustomTheme() {
  const id = customThemeForm.id.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-')
  if (!id) return

  const theme: ThemeOption = {
    id,
    label: customThemeForm.label.trim() || 'Custom theme',
    description: 'User-defined commercial theme.',
    mode: 'light',
    type: 'custom',
    tags: ['custom'],
    tokens: {
      bg: customThemeForm.bg,
      surface: customThemeForm.surface,
      ink: customThemeForm.ink,
      muted: '#64748b',
      line: '#d8dee8',
      accent: customThemeForm.accent,
      accent2: customThemeForm.accent,
      radius: '8px',
      shadow: '0 18px 50px rgb(24 33 29 / 10%)',
      focus: '#2563eb',
      danger: '#b42318',
      fontBody: 'Inter, ui-sans-serif, system-ui, sans-serif',
    },
  }

  customThemes.value = [theme, ...customThemes.value.filter((item) => item.id !== id)]
  form.themeIds = [...new Set([...form.themeIds, id])]
  liveMessage.value = t('customThemeCreated', { theme: theme.label })
}

function removeCustomTheme(themeId: string) {
  customThemes.value = customThemes.value.filter((theme) => theme.id !== themeId)
  form.themeIds = form.themeIds.filter((id) => id !== themeId)
  liveMessage.value = t('customThemeRemoved')
}

async function scanTemplateContent() {
  error.value = ''
  try {
    scanResult.value = await api.scanTemplate(scanSample.value, form.template)
    liveMessage.value = t('templateScanCompleted')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
    liveMessage.value = error.value
  }
}

async function runPrivateMigration() {
  isMigrating.value = true
  migrationMessage.value = ''
  try {
    const result = await api.runPrivateMigration()
    migrationMessage.value = t('migrationFinished', {
      tables: String(result.tables),
      seeds: String(result.seedStatements),
    })
    liveMessage.value = migrationMessage.value
  } catch (err) {
    migrationMessage.value = err instanceof Error ? err.message : t('submitError')
  } finally {
    isMigrating.value = false
  }
}

async function restorePlatformSession() {
  if (!platformToken.value) return
  await refreshPlatformConsole()
}

async function loginPlatform() {
  isAuthLoading.value = true
  authMessage.value = ''
  try {
    const session = await api.login({
      email: authForm.email,
      password: authForm.password,
    })
    platformToken.value = session.token
    platformSession.value = session
    authForm.password = ''
    await refreshPlatformConsole()
    authMessage.value = t('signInSuccess')
    liveMessage.value = authMessage.value
  } catch (err) {
    authMessage.value = err instanceof Error ? err.message : t('loginFailed')
  } finally {
    isAuthLoading.value = false
  }
}

async function logoutPlatform() {
  isAuthLoading.value = true
  try {
    if (platformToken.value) {
      await api.logout(platformToken.value)
    }
  } catch {
    // Local session state is still cleared if the server-side token is already gone.
  } finally {
    clearPlatformSession()
    authMessage.value = t('signedOut')
    liveMessage.value = authMessage.value
    isAuthLoading.value = false
  }
}

async function refreshPlatformConsole() {
  if (!platformToken.value) return
  isAuthLoading.value = true
  try {
    const [session, users, roles, events] = await Promise.all([
      api.getCurrentUser(platformToken.value),
      api.getUsers(platformToken.value),
      api.getRoles(platformToken.value),
      api.getAuditEvents(platformToken.value),
    ])
    platformSession.value = session
    platformUsers.value = users
    platformRoles.value = roles
    auditEvents.value = events
  } catch (err) {
    clearPlatformSession()
    authMessage.value = err instanceof Error ? err.message : t('sessionExpired')
  } finally {
    isAuthLoading.value = false
  }
}

function clearPlatformSession() {
  platformToken.value = ''
  platformSession.value = null
  platformUsers.value = []
  platformRoles.value = []
  auditEvents.value = []
}

async function refreshGenerationRecords() {
  try {
    generationRecords.value = await api.getGenerationRecords()
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
  }
}

async function refreshProjects() {
  try {
    projectRecords.value = await api.getProjects()
    if (!selectedDeployProjectId.value && projectRecords.value.length) {
      selectedDeployProjectId.value = projectRecords.value[0].id
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
  }
}

async function refreshDeploymentConsole() {
  try {
    const [targets, runs] = await Promise.all([api.getDeployTargets(), api.getDeploymentRuns()])
    deployTargets.value = targets
    deploymentRuns.value = runs
    const activeTarget = targets.find((target) => target.status === 'active') ?? targets[0]
    if (activeTarget && !targets.some((target) => target.id === selectedDeployTargetId.value)) {
      selectedDeployTargetId.value = activeTarget.id
    }
    if (!deploymentRun.value && runs.length) {
      deploymentRun.value = runs[0]
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
  }
}

async function openProject(projectId: string) {
  error.value = ''
  try {
    const [projectBlueprint, artifacts] = await Promise.all([
      api.getProjectBlueprint(projectId),
      api.getProjectArtifacts(projectId),
    ])
    blueprint.value = projectBlueprint
    projectArtifacts.value = artifacts
    previewSession.value = null
    previewLogs.value = ''
    activeProjectId.value = projectId
    selectedDeployProjectId.value = projectId
    liveMessage.value = t('projectOpened', { name: projectBlueprint.name })
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
    liveMessage.value = error.value
  }
}

async function startPreview(projectId: string) {
  error.value = ''
  isPreviewing.value = true
  try {
    const session = await api.startProjectPreview(projectId)
    previewSession.value = session
    activeProjectId.value = projectId
    previewLogs.value = await api.getJobLogs(session.id)
    liveMessage.value = t('previewReady', { name: projectId })
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('previewFailed')
    liveMessage.value = error.value
  } finally {
    isPreviewing.value = false
  }
}

async function refreshPreviewLogs() {
  if (!previewSession.value) return
  try {
    previewLogs.value = await api.getJobLogs(previewSession.value.id)
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
  }
}

async function stopPreview() {
  if (!previewSession.value) return
  error.value = ''
  try {
    const stopped = await api.stopPreview(previewSession.value.id)
    previewSession.value = stopped
    previewLogs.value = await api.getJobLogs(stopped.id)
    liveMessage.value = t('previewStopped')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
    liveMessage.value = error.value
  }
}

async function deploySelectedProject() {
  const projectId = selectedDeployProjectId.value || activeProjectId.value || blueprint.value?.id
  if (!projectId) {
    error.value = t('selectProjectToDeploy')
    liveMessage.value = error.value
    return
  }

  error.value = ''
  deploymentMessage.value = ''
  isDeploying.value = true
  try {
    const run = await api.deployProject(projectId, selectedDeployTargetId.value || 'local-static')
    deploymentRun.value = run
    deploymentLogs.value = await api.getJobLogs(run.id)
    deploymentMessage.value = t('deploymentReady', { name: projectId })
    liveMessage.value = deploymentMessage.value
    await refreshDeploymentConsole()
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('deploymentFailed')
    liveMessage.value = error.value
  } finally {
    isDeploying.value = false
  }
}

async function refreshDeploymentLogs() {
  if (!deploymentRun.value) return
  try {
    deploymentLogs.value = await api.getJobLogs(deploymentRun.value.id)
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
  }
}

async function stopDeployment() {
  if (!deploymentRun.value) return
  error.value = ''
  try {
    const stopped = await api.stopDeployment(deploymentRun.value.id)
    deploymentRun.value = stopped
    deploymentLogs.value = await api.getJobLogs(stopped.id)
    deploymentMessage.value = t('deploymentStopped')
    liveMessage.value = deploymentMessage.value
    await refreshDeploymentConsole()
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
    liveMessage.value = error.value
  }
}

function formatRecordDate(value: string) {
  return new Intl.DateTimeFormat(activeLanguage.value, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

function detailText(detail: Record<string, string>) {
  const entries = Object.entries(detail)
  if (!entries.length) return '-'
  return entries.map(([key, value]) => `${key}: ${value}`).join(' / ')
}

function statusLabel(status: string) {
  return lc(`status.${status}`, status)
}

function modeLabel(mode: string) {
  return lc(`mode.${mode}`, mode)
}

function themeTypeLabel(type: string) {
  return lc(`themeType.${type}`, type)
}

function riskLabel(riskLevel: string) {
  return lc(`risk.${riskLevel}`, riskLevel)
}

function sourceLabel(source: string) {
  return lc(`source.${source}`, source)
}

function macroLabel(key: string) {
  return `$M{${key}}`
}

function selectTheme(themeId: ThemeId) {
  activeTheme.value = themeId
  liveMessage.value = t('themeChanged', { theme: activeThemeName.value })
  closePopover()
}

function selectLanguage(languageId: LanguageId) {
  activeLanguage.value = languageId
  liveMessage.value = t('languageChanged', { language: activeLanguageOption.value.nativeName })
  closePopover()
}

function showPopover(popoverId: PopoverId) {
  openPopover.value = popoverId
}

function togglePopover(popoverId: PopoverId) {
  openPopover.value = openPopover.value === popoverId ? null : popoverId
}

function closePopover() {
  openPopover.value = null
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
}

function closePopoverAfterFocusLeaves(event: FocusEvent) {
  const nextTarget = event.relatedTarget
  if (nextTarget instanceof Node && event.currentTarget instanceof Node) {
    if (event.currentTarget.contains(nextTarget)) return
  }
  openPopover.value = null
}

async function generate() {
  if (!canGenerate.value) return

  isLoading.value = true
  error.value = ''
  liveMessage.value = t('generatingStatus')

  try {
    blueprint.value = await api.generateProject({
      ...form,
      features: [...form.features],
      presets: [...form.presets],
      themeIds: [...form.themeIds],
      customThemes: [...customThemes.value],
      variables: { ...form.variables },
    })
    savedRequests.value = [{ ...form, features: [...form.features] }, ...savedRequests.value].slice(0, 5)
    liveMessage.value = t('generatedStatus', { name: blueprint.value.name })
    await Promise.all([refreshGenerationRecords(), refreshProjects()])
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
    liveMessage.value = error.value
  } finally {
    isLoading.value = false
  }
}

async function exportProject() {
  if (!blueprint.value) {
    await generate()
  }

  isLoading.value = true
  error.value = ''

  try {
    if (form.deliveryMode === 'local') {
      const result = await api.writeProject({ ...form, features: [...form.features], presets: [...form.presets], themeIds: [...form.themeIds], customThemes: [...customThemes.value], variables: { ...form.variables } })
      liveMessage.value = t('localWriteSuccess', { path: result.path })
      await Promise.all([refreshGenerationRecords(), refreshProjects()])
      return
    }

    const blob = await api.packageProject({ ...form, features: [...form.features], presets: [...form.presets], themeIds: [...form.themeIds], customThemes: [...customThemes.value], variables: { ...form.variables } })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = blueprint.value?.delivery.zipName ?? `${form.name}.zip`
    link.click()
    URL.revokeObjectURL(url)
    liveMessage.value = t('packageDownloadSuccess', { name: link.download })
    await Promise.all([refreshGenerationRecords(), refreshProjects()])
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('submitError')
    liveMessage.value = error.value
  } finally {
    isLoading.value = false
  }
}

function downloadBlueprint() {
  if (!blueprint.value) return

  const blob = new Blob([generatedJson.value], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${blueprint.value.id}-blueprint.json`
  link.click()
  URL.revokeObjectURL(url)
  liveMessage.value = t('savedBlueprint', { name: blueprint.value.name })
}
</script>

<template>
  <div class="app-shell" :data-theme="activeTheme">
    <a class="skip-link" href="#main">{{ t('skipToMain') }}</a>

    <aside class="sidebar" :aria-label="t('globalNavigation')">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">YK</span>
        <div>
          <p class="eyebrow">{{ t('brandEyebrow') }}</p>
          <h1>{{ t('appTitle') }}</h1>
        </div>
      </div>

      <nav class="nav-list">
        <button class="nav-item" :class="{ active: activeView === 'generator' }" type="button" @click="activeView = 'generator'">{{ t('generator') }}</button>
        <button class="nav-item" :class="{ active: activeView === 'projects' }" type="button" @click="activeView = 'projects'">{{ t('navProjects') }}</button>
        <button class="nav-item" :class="{ active: activeView === 'templates' }" type="button" @click="activeView = 'templates'">{{ t('navTemplates') }}</button>
        <button class="nav-item" :class="{ active: activeView === 'themes' }" type="button" @click="activeView = 'themes'">{{ t('navThemes') }}</button>
        <button class="nav-item" :class="{ active: activeView === 'presets' }" type="button" @click="activeView = 'presets'">{{ t('navPresets') }}</button>
        <button class="nav-item" :class="{ active: activeView === 'deployment' }" type="button" @click="activeView = 'deployment'">{{ t('navDeployment') }}</button>
        <button class="nav-item" :class="{ active: activeView === 'runs' }" type="button" @click="activeView = 'runs'">{{ t('navRuns') }}</button>
        <button class="nav-item" :class="{ active: activeView === 'settings' }" type="button" @click="activeView = 'settings'">{{ t('navSettings') }}</button>
      </nav>

      <section class="sidebar-panel" aria-labelledby="recent-title">
        <h2 id="recent-title">{{ t('recent') }}</h2>
        <ol v-if="savedRequests.length" class="recent-list">
          <li v-for="item in savedRequests" :key="`${item.name}-${item.frontend}-${item.backend}`">
            <span>{{ item.name }}</span>
            <small>{{ item.frontend }} / {{ item.backend }}</small>
          </li>
        </ol>
        <p v-else class="muted">{{ t('noRecent') }}</p>
      </section>
    </aside>

    <main id="main" class="workspace">
      <section class="toolbar" :aria-label="t('toolbarStatus')">
        <div>
          <p class="eyebrow">{{ t('stackEyebrow') }}</p>
          <h2>{{ t('workspaceTitle') }}</h2>
        </div>
        <div class="toolbar-actions">
          <div
            class="language-menu"
            :class="{ 'is-open': openPopover === 'language' }"
            @mouseenter="showPopover('language')"
            @mouseleave="openPopover = null"
            @focusin="showPopover('language')"
            @focusout="closePopoverAfterFocusLeaves"
          >
            <button
              class="icon-trigger language-trigger"
              type="button"
              :aria-label="t('languagePicker')"
              :aria-expanded="openPopover === 'language'"
              aria-haspopup="true"
              @click.stop="togglePopover('language')"
            >
              <span aria-hidden="true">{{ activeLanguageOption.shortLabel }}</span>
            </button>
            <div v-show="openPopover === 'language'" class="language-popover" role="radiogroup" :aria-label="t('languageRegion')">
              <div class="popover-heading">
                <strong>{{ t('language') }}</strong>
                <span>{{ activeLanguageOption.nativeName }}</span>
              </div>
              <button
                v-for="language in languages"
                :key="language.id"
                class="language-option"
                type="button"
                role="radio"
                :aria-checked="activeLanguage === language.id"
                :class="{ selected: activeLanguage === language.id }"
                @click="selectLanguage(language.id)"
              >
                <strong>{{ language.nativeName }}</strong>
                <small>{{ lc(`language.${language.id}.label`, language.label) }}</small>
              </button>
            </div>
          </div>
          <div
            class="theme-menu"
            :class="{ 'is-open': openPopover === 'theme' }"
            @mouseenter="showPopover('theme')"
            @mouseleave="openPopover = null"
            @focusin="showPopover('theme')"
            @focusout="closePopoverAfterFocusLeaves"
          >
            <button
              class="icon-trigger theme-trigger"
              type="button"
              :aria-label="t('selectTheme')"
              :aria-expanded="openPopover === 'theme'"
              aria-haspopup="true"
              @click.stop="togglePopover('theme')"
            >
              <span class="theme-trigger-icon" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </button>
            <div v-show="openPopover === 'theme'" class="theme-popover" role="radiogroup" :aria-label="t('themePicker')">
              <div class="popover-heading">
                <strong>{{ t('theme') }}</strong>
                <span>{{ activeThemeName }}</span>
              </div>
              <button
                v-for="theme in themes"
                :key="theme.id"
                class="theme-option"
                type="button"
                role="radio"
                :aria-checked="activeTheme === theme.id"
                :class="{ selected: activeTheme === theme.id }"
                @click="selectTheme(theme.id)"
              >
                <span class="theme-swatch" :style="{ backgroundColor: theme.swatch }" aria-hidden="true" />
                <span>
                  <strong>{{ lc(`theme.${theme.id}.name`, theme.name) }}</strong>
                  <small>{{ lc(`theme.${theme.id}.tone`, theme.tone) }}</small>
                </span>
              </button>
            </div>
          </div>
          <div class="status-pill" role="status" aria-live="polite">
            {{ blueprint ? t('blueprintReady') : t('draftMode') }}
          </div>
        </div>
      </section>

      <div v-if="activeView === 'generator'" class="work-grid">
        <form id="generator" class="panel intake" @submit.prevent="generate">
          <div class="panel-heading">
            <h2>{{ t('intake') }}</h2>
            <span>{{ selectedFeatureText }}</span>
          </div>

          <label class="field">
            <span>{{ t('projectName') }}</span>
            <input v-model="form.name" name="name" autocomplete="off" required />
          </label>

          <label class="field">
            <span>{{ t('projectDescription') }}</span>
            <textarea v-model="form.description" name="description" rows="4" />
          </label>

          <fieldset class="template-grid">
            <legend>{{ t('projectType') }}</legend>
            <label v-for="template in catalog?.templates ?? []" :key="template.id" class="template-card">
              <input v-model="form.template" type="radio" name="template" :value="template.id" />
              <span>
                <strong>{{ lc(`template.${template.id}.label`, template.category) }}</strong>
                <small>{{ lc(`template.${template.id}.description`, template.description) }}</small>
              </span>
            </label>
          </fieldset>

          <fieldset class="template-grid">
            <legend>{{ t('industryPacks') }}</legend>
            <label class="template-card">
              <input v-model="form.industryPack" type="radio" name="industryPack" value="" />
              <span>
                <strong>{{ t('noIndustryPack') }}</strong>
                <small>{{ selectedTemplateFamily?.label ?? t('projectType') }}</small>
              </span>
            </label>
            <label
              v-for="pack in industryPacks"
              :key="pack.id"
              class="template-card"
              :class="{ disabled: !isIndustryCompatible(pack.id) }"
            >
              <input
                v-model="form.industryPack"
                type="radio"
                name="industryPack"
                :value="pack.id"
                :disabled="!isIndustryCompatible(pack.id)"
              />
              <span>
                <strong>{{ pack.label }}</strong>
                <small>{{ listPreview(pack.sections, 3) }}</small>
              </span>
            </label>
          </fieldset>

          <fieldset class="preset-grid">
            <legend>{{ t('presetFeatures') }}</legend>
            <div class="panel-heading compact-heading">
              <span>{{ selectedPresetText }}</span>
            </div>
            <label v-for="preset in catalog?.presets ?? []" :key="preset.id" class="preset-card">
              <input
                type="checkbox"
                :checked="form.presets.includes(preset.id)"
                @change="togglePreset(preset.id)"
              />
              <span>
                <strong>{{ lc(`preset.${preset.id}.label`, preset.label) }}</strong>
                <small>{{ lc(`preset.${preset.id}.preview`, preset.preview) }}</small>
              </span>
            </label>
          </fieldset>

          <fieldset class="theme-select-grid">
            <legend>{{ t('projectThemes') }}</legend>
            <label v-for="theme in availableThemes" :key="theme.id" class="theme-select-card">
              <input
                type="checkbox"
                :checked="form.themeIds.includes(theme.id)"
                @change="toggleProjectTheme(theme.id)"
              />
              <span class="theme-mini-swatch" :style="{ backgroundColor: theme.tokens.accent }" aria-hidden="true" />
              <span>
                <strong>{{ lc(`theme.${theme.id}.name`, theme.label) }}</strong>
                <small>{{ themeTypeLabel(theme.type) }} · {{ lc(`theme.${theme.id}.description`, theme.description) }}</small>
              </span>
            </label>
          </fieldset>

          <fieldset class="variable-grid">
            <legend>{{ t('variables') }}</legend>
            <label v-for="variable in catalog?.variables ?? []" :key="variable.key" class="field">
              <span>{{ lc(`variable.${variable.key}.label`, variable.label) }}</span>
              <input
                v-model="form.variables[variable.key]"
                :name="variable.key"
                :placeholder="variable.placeholder"
                autocomplete="off"
              />
            </label>
          </fieldset>

          <fieldset class="choice-group">
            <legend>{{ t('frontend') }}</legend>
            <label v-for="option in catalog?.frontends ?? []" :key="option.id" class="choice-card">
              <input v-model="form.frontend" type="radio" name="frontend" :value="option.id" />
              <span>
                <strong>{{ option.label }}</strong>
                <small>{{ lc(`stack.${option.id}.description`, option.description) }}</small>
              </span>
            </label>
          </fieldset>

          <fieldset class="choice-group">
            <legend>{{ t('backend') }}</legend>
            <label v-for="option in catalog?.backends ?? []" :key="option.id" class="choice-card">
              <input v-model="form.backend" type="radio" name="backend" :value="option.id" />
              <span>
                <strong>{{ option.label }}</strong>
                <small>{{ lc(`stack.${option.id}.description`, option.description) }}</small>
              </span>
            </label>
          </fieldset>

          <fieldset class="feature-grid">
            <legend>{{ t('featureCapabilities') }}</legend>
            <label v-for="feature in catalog?.features ?? []" :key="feature.id" class="feature-toggle">
              <input
                type="checkbox"
                :checked="form.features.includes(feature.id)"
                @change="toggleFeature(feature.id)"
              />
              <span>{{ lc(`feature.${feature.id}.label`, feature.label) }}</span>
            </label>
          </fieldset>

          <label class="field">
            <span>{{ t('designMode') }}</span>
            <select v-model="form.designMode" name="designMode">
              <option value="operational">{{ lc('designMode.operational', 'Operational') }}</option>
              <option value="minimal">{{ lc('designMode.minimal', 'Minimal') }}</option>
              <option value="expressive">{{ lc('designMode.expressive', 'Expressive') }}</option>
            </select>
          </label>

          <fieldset class="delivery-grid">
            <legend>{{ t('delivery') }}</legend>
            <label class="feature-toggle">
              <input v-model="form.deliveryMode" type="radio" name="deliveryMode" value="download" />
              <span>{{ t('downloadPackage') }}</span>
            </label>
            <label class="feature-toggle">
              <input v-model="form.deliveryMode" type="radio" name="deliveryMode" value="local" />
              <span>{{ t('targetDirectory') }}</span>
            </label>
          </fieldset>

          <label v-if="form.deliveryMode === 'local'" class="field">
            <span>{{ t('projectDirectory') }}</span>
            <input v-model="form.targetDir" name="targetDir" autocomplete="off" />
          </label>

          <p v-if="error" class="error" role="alert">{{ error }}</p>

          <button class="primary-action" type="submit" :disabled="!canGenerate">
            {{ isLoading ? t('generating') : t('generateBlueprint') }}
          </button>
        </form>

        <section class="panel output" aria-labelledby="blueprint-title">
          <div class="panel-heading">
            <h2 id="blueprint-title">{{ t('blueprint') }}</h2>
            <span>{{ blueprint?.stack.frontend ?? 'vue' }} / {{ blueprint?.stack.backend ?? 'go' }}</span>
          </div>

          <div v-if="blueprint" class="blueprint">
            <header class="blueprint-header">
              <div>
                <p class="eyebrow">{{ blueprint.id }}</p>
                <h3>{{ blueprint.name }}</h3>
              </div>
              <p>{{ localizedSummary(blueprint.summary) }}</p>
              <button class="secondary-action" type="button" @click="downloadBlueprint">
                {{ t('downloadJson') }}
              </button>
              <button class="primary-action export-action" type="button" :disabled="isLoading" @click="exportProject">
                {{ form.deliveryMode === 'local' ? t('writeLocal') : t('downloadPackage') }}
              </button>
            </header>

            <section class="preview-card" :aria-label="t('templatePreview')">
              <div class="preview-topline">
                <span>{{ lc(`template.${blueprint.template.id}.label`, blueprint.template.category) }}</span>
                <small>{{ lc(`template.${blueprint.template.id}.description`, blueprint.template.label) }}</small>
              </div>
              <h3>{{ blueprint.preview.title }}</h3>
              <p>{{ blueprint.preview.subtitle }}</p>
              <button type="button">{{ blueprint.preview.primaryCta }}</button>
              <div class="preview-sections">
                <span v-for="section in blueprint.preview.sections" :key="section">{{ lc(`preview.${section}`, section) }}</span>
              </div>
              <div class="preview-badges">
                <span v-for="badge in blueprint.preview.badges" :key="badge">{{ lc(`preset.${badge}.label`, badge) }}</span>
              </div>
            </section>

            <section class="decision-strip" :aria-label="t('designDecisionLabel')">
              <strong>{{ t('design') }}</strong>
              <span>{{ localizeExact(blueprint.designDecision) }}</span>
            </section>

            <section class="result-section">
              <h3>{{ t('qualityChecks') }}</h3>
              <div class="quality-grid">
                <article v-for="check in blueprint.quality" :key="check.id" class="quality-card" :data-status="check.status">
                  <strong>{{ lc(`quality.${check.id}.label`, check.label) }}</strong>
                  <span>{{ lc(`qualityStatus.${check.status}`, check.status) }}</span>
                  <p>{{ localizeExact(check.detail) }}</p>
                </article>
              </div>
            </section>

            <section class="result-section">
              <h3>{{ t('routes') }}</h3>
              <ul class="route-list">
                <li v-for="route in blueprint.routes" :key="route.path">
                  <code>{{ route.path }}</code>
                  <span>{{ localizeExact(route.purpose) }}</span>
                  <small>{{ lc(`access.${route.accessLevel}`, route.accessLevel) }}</small>
                </li>
              </ul>
            </section>

            <section class="result-section">
              <h3>{{ t('modules') }}</h3>
              <div class="module-grid">
                <article v-for="module in blueprint.modules" :key="module.name" class="module-card">
                  <h4>{{ localizedModuleName(module.name) }}</h4>
                  <p>{{ localizeExact(module.responsibility) }}</p>
                </article>
              </div>
            </section>

            <section class="result-section">
              <h3>{{ t('files') }}</h3>
              <ul class="file-list">
                <li v-for="file in blueprint.files" :key="file.path">
                  <code>{{ file.path }}</code>
                  <span>{{ lc(`file.${file.path}`, localizeExact(file.purpose)) }}</span>
                </li>
              </ul>
            </section>

            <div class="support-grid">
              <section class="result-section">
                <h3>{{ t('nextSteps') }}</h3>
                <ol class="check-list">
                  <li v-for="step in blueprint.nextSteps" :key="step">{{ localizeExact(step) }}</li>
                </ol>
              </section>

              <section class="result-section">
                <h3>{{ t('accessibility') }}</h3>
                <ol class="check-list">
                  <li v-for="item in blueprint.accessibility" :key="item">{{ localizeExact(item) }}</li>
                </ol>
              </section>
            </div>
          </div>

          <div v-else class="empty-state">
            <p class="eyebrow">{{ t('ready') }}</p>
            <h3>{{ t('emptyTitle') }}</h3>
            <p>{{ t('emptyDescription') }}</p>
          </div>
        </section>
      </div>

      <div v-else-if="activeView === 'projects'" class="management-view">
        <section class="panel management-panel" aria-labelledby="projects-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('projectLibrary') }}</p>
              <h2 id="projects-title">{{ t('navProjects') }}</h2>
            </div>
            <button class="secondary-action" type="button" @click="refreshProjects">{{ t('refresh') }}</button>
          </div>

          <div class="stats-grid">
            <article>
              <span>{{ t('navProjects') }}</span>
              <strong>{{ projectStats.projects }}</strong>
            </article>
            <article>
              <span>{{ t('files') }}</span>
              <strong>{{ projectStats.files }}</strong>
            </article>
          </div>

          <div v-if="projectRecords.length" class="records-table compact-records project-records" role="table" :aria-label="t('navProjects')">
            <div class="records-row records-head" role="row">
              <span role="columnheader">{{ t('projectName') }}</span>
              <span role="columnheader">{{ t('projectType') }}</span>
              <span role="columnheader">{{ t('stack') }}</span>
              <span role="columnheader">{{ t('files') }}</span>
              <span role="columnheader">{{ t('updatedAt') }}</span>
              <span role="columnheader">{{ t('status') }}</span>
              <span role="columnheader">{{ t('blueprint') }}</span>
              <span role="columnheader">{{ t('templatePreview') }}</span>
            </div>
            <div v-for="project in projectRecords" :key="project.id" class="records-row" :class="{ selected: activeProjectId === project.id }" role="row">
              <strong role="cell">{{ project.name }}</strong>
              <span role="cell">{{ project.industryPackLabel ? `${project.templateLabel} · ${project.industryPackLabel}` : project.templateLabel }}</span>
              <span role="cell">{{ project.frontend }} / {{ project.backend }}</span>
              <span role="cell">{{ project.fileCount }}</span>
              <span role="cell">{{ formatRecordDate(project.updatedAt) }}</span>
              <span role="cell" class="status-badge" :data-status="project.status">{{ project.status }}</span>
              <button class="secondary-action" type="button" @click="openProject(project.id)">{{ t('openBlueprint') }}</button>
              <button class="secondary-action" type="button" :disabled="isPreviewing" @click="startPreview(project.id)">
                {{ isPreviewing && activeProjectId === project.id ? t('generating') : t('startPreview') }}
              </button>
            </div>
          </div>
          <div v-else class="empty-state compact-empty">
            <p class="eyebrow">{{ t('ready') }}</p>
            <h3>{{ t('noProjects') }}</h3>
            <p>{{ t('noProjectsDescription') }}</p>
          </div>

          <section v-if="projectArtifacts" class="result-section" aria-labelledby="project-artifacts-title">
            <div class="panel-heading compact-heading">
              <div>
                <p class="eyebrow">{{ projectArtifacts.projectId }}</p>
                <h3 id="project-artifacts-title">{{ t('artifacts') }}</h3>
              </div>
              <span>{{ projectArtifacts.zipName }} · {{ projectArtifacts.fileCount }} {{ t('files') }}</span>
            </div>
            <div class="file-manifest-list">
              <article v-for="file in projectArtifacts.files" :key="file.path" class="manifest-row compact-manifest">
                <code>{{ file.path }}</code>
                <span>{{ localizeExact(file.purpose) }}</span>
              </article>
            </div>
          </section>

          <section v-if="previewSession" class="result-section preview-session-panel" aria-labelledby="preview-session-title">
            <div class="panel-heading compact-heading">
              <div>
                <p class="eyebrow">{{ previewSession.id }}</p>
                <h3 id="preview-session-title">{{ t('previewSession') }}</h3>
              </div>
              <div class="toolbar-actions">
                <span class="status-badge" :data-status="previewSession.status">{{ previewSession.status }}</span>
                <button v-if="previewSession.status === 'running'" class="secondary-action" type="button" @click="stopPreview">{{ t('stopPreview') }}</button>
              </div>
            </div>
            <div class="stats-grid">
              <article>
                <span>{{ t('previewUrl') }}</span>
                <strong><a :href="previewSession.url" target="_blank" rel="noreferrer">{{ previewSession.url }}</a></strong>
              </article>
              <article>
                <span>{{ t('workspaceDir') }}</span>
                <strong>{{ previewSession.workspaceDir }}</strong>
              </article>
              <article>
                <span>{{ t('previewRuntime') }}</span>
                <strong>{{ previewSession.runtime }}</strong>
              </article>
              <article>
                <span>{{ t('previewPort') }}</span>
                <strong>{{ previewSession.port }}</strong>
              </article>
              <article>
                <span>{{ t('previewPid') }}</span>
                <strong>{{ previewSession.pid }}</strong>
              </article>
              <article>
                <span>{{ t('expiresAt') }}</span>
                <strong>{{ formatRecordDate(previewSession.expiresAt) }}</strong>
              </article>
            </div>
            <div class="template-compat">
              <span>{{ t('previewCommand') }}</span>
              <strong>{{ previewSession.command.join(' ') }}</strong>
            </div>
            <iframe v-if="previewSession.status === 'running'" class="preview-frame" :src="previewSession.url" :title="t('templatePreview')" />
            <div class="panel-heading compact-heading">
              <div>
                <p class="eyebrow">{{ t('logPath') }}</p>
                <h3>{{ t('jobLogs') }}</h3>
              </div>
              <button class="secondary-action" type="button" @click="refreshPreviewLogs">{{ t('refresh') }}</button>
            </div>
            <pre class="log-output">{{ previewLogs }}</pre>
          </section>
        </section>
      </div>

      <div v-else-if="activeView === 'templates'" class="management-view">
        <section class="panel management-panel" aria-labelledby="templates-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('assetManagement') }}</p>
              <h2 id="templates-title">{{ t('templateLibrary') }}</h2>
            </div>
            <span>{{ catalog?.templates.length ?? 0 }} {{ t('items') }} · {{ templateFamilies.length }} {{ t('templateFamilies') }}</span>
          </div>

          <div class="stats-grid">
            <article>
              <span>{{ t('templateFamilies') }}</span>
              <strong>{{ templateFamilies.length }}</strong>
            </article>
            <article>
              <span>{{ t('industryPacks') }}</span>
              <strong>{{ industryPacks.length }}</strong>
            </article>
          </div>

          <div class="asset-grid family-grid">
            <article v-for="family in templateFamilies" :key="family.id" class="asset-card">
              <header class="asset-card-header">
                <div>
                  <p class="eyebrow">{{ family.id }}</p>
                  <h3>{{ family.category }}</h3>
                </div>
                <span class="status-badge">{{ family.examples.length }} {{ t('items') }}</span>
              </header>
              <p>{{ family.description }}</p>
              <div class="chip-row">
                <span v-for="example in family.examples" :key="example" class="soft-chip">{{ example }}</span>
              </div>
              <div class="chip-row">
                <span v-for="useCase in family.useCases" :key="useCase" class="soft-chip">{{ useCase }}</span>
              </div>
            </article>
          </div>

          <div class="asset-grid">
            <article
              v-for="template in catalog?.templates ?? []"
              :key="template.id"
              class="asset-card"
              :class="{ selected: form.template === template.id }"
            >
              <header class="asset-card-header">
                <div>
                  <p class="eyebrow">{{ template.id }}</p>
                  <h3>{{ lc(`template.${template.id}.label`, template.category) }}</h3>
                </div>
                <div class="badge-stack">
                  <span class="status-badge" :data-status="template.status">{{ statusLabel(template.status) }}</span>
                  <span class="status-badge" :data-status="template.riskLevel">{{ riskLabel(template.riskLevel) }}</span>
                </div>
              </header>
              <p>{{ lc(`template.${template.id}.description`, template.description) }}</p>
              <dl class="asset-meta">
                <div>
                  <dt>{{ t('version') }}</dt>
                  <dd>{{ template.version }}</dd>
                </div>
                <div>
                  <dt>{{ t('templateFamily') }}</dt>
                  <dd>{{ familyLabel(template.familyId) }}</dd>
                </div>
                <div>
                  <dt>{{ t('prototype') }}</dt>
                  <dd>{{ template.prototype }}</dd>
                </div>
              </dl>
              <div class="template-compat">
                <span>{{ t('compatibility') }}</span>
                <strong>{{ template.compatibility.join(' / ') }}</strong>
              </div>
              <div class="template-compat">
                <span>{{ t('compatibleIndustries') }}</span>
                <strong>{{ listPreview(template.compatibleIndustries) }}</strong>
              </div>
              <div v-if="template.requiredPresets.length" class="template-compat">
                <span>{{ t('requiredPresets') }}</span>
                <strong>{{ template.requiredPresets.join(' / ') }}</strong>
              </div>
              <div class="chip-row" :aria-label="t('templateVariables')">
                <code v-for="variable in template.variables" :key="variable">{{ macroLabel(variable) }}</code>
              </div>
              <div class="chip-row">
                <span v-for="tag in template.tags" :key="tag" class="soft-chip">{{ tag }}</span>
              </div>
              <button class="secondary-action" type="button" @click="applyTemplate(template.id)">
                {{ form.template === template.id ? t('currentTemplate') : t('useTemplate') }}
              </button>
            </article>
          </div>
        </section>

        <section class="panel management-panel" aria-labelledby="industry-packs-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('industryCoverage') }}</p>
              <h2 id="industry-packs-title">{{ t('industryPacks') }}</h2>
            </div>
            <span>{{ industryPacks.length }} {{ t('items') }}</span>
          </div>

          <div class="asset-grid">
            <article v-for="pack in industryPacks" :key="pack.id" class="asset-card">
              <header class="asset-card-header">
                <div>
                  <p class="eyebrow">{{ pack.id }}</p>
                  <h3>{{ pack.label }}</h3>
                </div>
                <span class="status-badge">{{ pack.sectors.length }} {{ t('items') }}</span>
              </header>
              <p>{{ pack.description }}</p>
              <dl class="asset-meta">
                <div>
                  <dt>{{ t('templateFamilies') }}</dt>
                  <dd>{{ pack.recommendedFamilies.length }}</dd>
                </div>
                <div>
                  <dt>{{ t('presetFeatures') }}</dt>
                  <dd>{{ pack.presets.length }}</dd>
                </div>
                <div>
                  <dt>{{ t('templateFiles') }}</dt>
                  <dd>{{ pack.sections.length }}</dd>
                </div>
              </dl>
              <div class="template-compat">
                <span>{{ t('templateFamilies') }}</span>
                <strong>{{ pack.recommendedFamilies.map(familyLabel).join(' / ') }}</strong>
              </div>
              <div class="chip-row">
                <span v-for="sector in pack.sectors" :key="sector" class="soft-chip">{{ sector }}</span>
              </div>
              <div class="chip-row">
                <span v-for="section in pack.sections" :key="section" class="soft-chip">{{ section }}</span>
              </div>
            </article>
          </div>
        </section>

        <section class="panel management-panel" aria-labelledby="scan-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('macroSyntax') }}</p>
              <h2 id="scan-title">{{ t('autoVariableScan') }}</h2>
            </div>
            <span>$M{namespace.key}</span>
          </div>

          <div class="split-management">
            <label class="field">
              <span>{{ t('templateSnippet') }}</span>
              <textarea v-model="scanSample" rows="10" spellcheck="false" />
            </label>
            <div class="scan-panel">
              <div class="fact-row">
                <span>{{ t('activeTemplate') }}</span>
                <strong>{{ activeTemplate ? lc(`template.${activeTemplate.id}.label`, activeTemplate.category) : '-' }}</strong>
              </div>
              <div class="fact-row">
                <span>{{ t('templateFamily') }}</span>
                <strong>{{ selectedTemplateFamily ? `${selectedTemplateFamily.category} · ${selectedTemplateFamily.label}` : '-' }}</strong>
              </div>
              <div class="fact-row">
                <span>{{ t('templateVariables') }}</span>
                <strong>{{ selectedTemplateVariableText }}</strong>
              </div>
              <div class="fact-row">
                <span>{{ t('templateFiles') }}</span>
                <strong>{{ templateGovernanceStats.requiredFiles }} {{ t('required') }} · {{ templateGovernanceStats.optionalFiles }} {{ t('optional') }}</strong>
              </div>
              <div class="fact-row">
                <span>{{ t('compatibility') }}</span>
                <strong>{{ templateGovernanceStats.compatibility }}</strong>
              </div>
              <div class="fact-row">
                <span>{{ t('compatibleIndustries') }}</span>
                <strong>{{ templateGovernanceStats.industries }}</strong>
              </div>
              <button class="primary-action" type="button" @click="scanTemplateContent">
                {{ t('scanVariables') }}
              </button>
              <div v-if="scanResult" class="scan-result" role="status">
                <div class="scan-score">
                  <strong>{{ t('variableCoverage') }}</strong>
                  <span>{{ scanResult.coverage }}%</span>
                </div>
                <div v-if="scanResult.variables.length" class="chip-row">
                  <code v-for="variable in scanResult.variables" :key="variable">{{ macroLabel(variable) }}</code>
                </div>
                <p v-else class="muted">{{ t('noVariablesDetected') }}</p>
                <div v-if="scanResult.missingVariables.length" class="scan-list">
                  <strong>{{ t('missingVariables') }}</strong>
                  <code v-for="variable in scanResult.missingVariables" :key="variable">{{ macroLabel(variable) }}</code>
                </div>
                <div v-if="scanResult.extraVariables.length" class="scan-list">
                  <strong>{{ t('extraVariables') }}</strong>
                  <code v-for="variable in scanResult.extraVariables" :key="variable">{{ macroLabel(variable) }}</code>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section v-if="activeTemplate" class="panel management-panel" aria-labelledby="template-files-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ sourceLabel(activeTemplate.source) }} · {{ activeTemplate.license }}</p>
              <h2 id="template-files-title">{{ t('templateFileManifest') }}</h2>
            </div>
            <span>{{ t('updatedAt') }} {{ activeTemplate.updatedAt }}</span>
          </div>

          <div class="file-manifest-list">
            <article v-for="file in activeTemplate.files" :key="file.path" class="manifest-row">
              <div>
                <code>{{ file.path }}</code>
                <p>{{ localizeExact(file.purpose) }}</p>
              </div>
              <span class="status-badge" :data-status="file.required ? 'published' : 'draft'">
                {{ file.required ? t('required') : t('optional') }}
              </span>
              <div class="chip-row">
                <code v-for="variable in file.variables" :key="variable">{{ macroLabel(variable) }}</code>
              </div>
            </article>
          </div>
        </section>
      </div>

      <div v-else-if="activeView === 'themes'" class="management-view">
        <section class="panel management-panel" aria-labelledby="themes-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('designTokens') }}</p>
              <h2 id="themes-title">{{ t('themeLibrary') }}</h2>
            </div>
            <span>{{ selectedThemeText }}</span>
          </div>

          <div class="theme-library-grid">
            <article
              v-for="theme in availableThemes"
              :key="theme.id"
              class="theme-asset-card"
              :class="{ selected: form.themeIds.includes(theme.id) }"
            >
              <div class="theme-preview-strip" :style="{ backgroundColor: theme.tokens.bg }">
                <span :style="{ backgroundColor: theme.tokens.accent }" />
                <span :style="{ backgroundColor: theme.tokens.surface }" />
                <span :style="{ backgroundColor: theme.tokens.ink }" />
              </div>
              <header class="asset-card-header">
                <div>
                  <p class="eyebrow">{{ theme.id }}</p>
                  <h3>{{ lc(`theme.${theme.id}.name`, theme.label) }}</h3>
                </div>
                <span class="status-badge">{{ themeTypeLabel(theme.type) }}</span>
              </header>
              <p>{{ lc(`theme.${theme.id}.description`, theme.description) }}</p>
              <dl class="token-grid">
                <div>
                  <dt>{{ t('background') }}</dt>
                  <dd>{{ theme.tokens.bg }}</dd>
                </div>
                <div>
                  <dt>{{ t('surface') }}</dt>
                  <dd>{{ theme.tokens.surface }}</dd>
                </div>
                <div>
                  <dt>{{ t('accent') }}</dt>
                  <dd>{{ theme.tokens.accent }}</dd>
                </div>
                <div>
                  <dt>{{ t('textColor') }}</dt>
                  <dd>{{ theme.tokens.ink }}</dd>
                </div>
              </dl>
              <div class="asset-actions">
                <button class="secondary-action" type="button" @click="toggleManagedTheme(theme.id)">
                  {{ form.themeIds.includes(theme.id) ? t('removeFromProject') : t('addToProject') }}
                </button>
                <button
                  v-if="theme.type === 'custom'"
                  class="ghost-action"
                  type="button"
                  @click="removeCustomTheme(theme.id)"
                >
                  {{ t('removeTheme') }}
                </button>
              </div>
            </article>
          </div>
        </section>

        <section class="panel management-panel" aria-labelledby="custom-theme-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('customTheme') }}</p>
              <h2 id="custom-theme-title">{{ t('createTheme') }}</h2>
            </div>
            <span>{{ customThemes.length }} {{ t('items') }}</span>
          </div>

          <form class="custom-theme-form" @submit.prevent="addCustomTheme">
            <label class="field">
              <span>{{ t('themeId') }}</span>
              <input v-model="customThemeForm.id" autocomplete="off" />
            </label>
            <label class="field">
              <span>{{ t('themeLabel') }}</span>
              <input v-model="customThemeForm.label" autocomplete="off" />
            </label>
            <label class="field color-field">
              <span>{{ t('accent') }}</span>
              <input v-model="customThemeForm.accent" type="color" />
            </label>
            <label class="field color-field">
              <span>{{ t('background') }}</span>
              <input v-model="customThemeForm.bg" type="color" />
            </label>
            <label class="field color-field">
              <span>{{ t('surface') }}</span>
              <input v-model="customThemeForm.surface" type="color" />
            </label>
            <label class="field color-field">
              <span>{{ t('textColor') }}</span>
              <input v-model="customThemeForm.ink" type="color" />
            </label>
            <button class="primary-action" type="submit">{{ t('createTheme') }}</button>
          </form>
        </section>
      </div>

      <div v-else-if="activeView === 'presets'" class="management-view">
        <section class="panel management-panel" aria-labelledby="presets-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('presetGovernance') }}</p>
              <h2 id="presets-title">{{ t('presetLibrary') }}</h2>
            </div>
            <span>{{ selectedPresetText }}</span>
          </div>

          <div class="asset-grid">
            <article
              v-for="preset in catalog?.presets ?? []"
              :key="preset.id"
              class="asset-card"
              :class="{ selected: form.presets.includes(preset.id) }"
            >
              <header class="asset-card-header">
                <div>
                  <p class="eyebrow">{{ preset.id }}</p>
                  <h3>{{ lc(`preset.${preset.id}.label`, preset.label) }}</h3>
                </div>
                <span class="status-badge" :data-status="preset.status">{{ statusLabel(preset.status) }}</span>
              </header>
              <p>{{ lc(`preset.${preset.id}.preview`, preset.preview) }}</p>
              <div class="preset-preview" :data-preset="preset.id">
                <span />
                <span />
                <span />
              </div>
              <div class="chip-row">
                <span v-for="tag in preset.tags" :key="tag" class="soft-chip">{{ tag }}</span>
              </div>
              <button class="secondary-action" type="button" @click="toggleManagedPreset(preset.id)">
                {{ form.presets.includes(preset.id) ? t('disablePreset') : t('enablePreset') }}
              </button>
            </article>
          </div>
        </section>
      </div>

      <div v-else-if="activeView === 'deployment'" class="management-view">
        <section class="panel management-panel" aria-labelledby="deployment-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('privateDeployment') }}</p>
              <h2 id="deployment-title">{{ t('mysqlSchema') }}</h2>
            </div>
            <div class="toolbar-actions">
              <span>{{ assetSchema?.engine ?? 'mysql' }} · v{{ assetSchema?.version ?? '001' }}</span>
              <button class="secondary-action" type="button" :disabled="isMigrating" @click="runPrivateMigration">
                {{ isMigrating ? t('generating') : t('runMigration') }}
              </button>
            </div>
          </div>

          <p v-if="migrationMessage" class="status-note" role="status">{{ migrationMessage }}</p>
          <p v-if="deploymentMessage" class="status-note" role="status">{{ deploymentMessage }}</p>

          <div class="deploy-workbench">
            <div class="deploy-controls">
              <label class="field">
                <span>{{ t('deployProject') }}</span>
                <select v-model="selectedDeployProjectId">
                  <option value="">{{ t('noneSelected') }}</option>
                  <option v-for="project in projectRecords" :key="project.id" :value="project.id">
                    {{ project.name }} · {{ project.templateLabel }}
                  </option>
                </select>
              </label>
              <label class="field">
                <span>{{ t('deployTarget') }}</span>
                <select v-model="selectedDeployTargetId">
                  <option v-for="target in deployTargets" :key="target.id" :value="target.id">
                    {{ target.name }} · {{ statusLabel(target.status) }}
                  </option>
                </select>
              </label>
              <button class="primary-action" type="button" :disabled="isDeploying || !projectRecords.length" @click="deploySelectedProject">
                {{ isDeploying ? t('generating') : t('runDeployment') }}
              </button>
            </div>

            <div class="asset-grid">
              <article v-for="target in deployTargets" :key="target.id" class="asset-card">
                <header class="asset-card-header">
                  <div>
                    <p class="eyebrow">{{ lc(`deployTarget.${target.type}.label`, target.type) }}</p>
                    <h3>{{ target.name }}</h3>
                  </div>
                  <span class="status-badge" :data-status="target.status">{{ statusLabel(target.status) }}</span>
                </header>
                <p>{{ target.description }}</p>
                <div class="template-compat">
                  <span>{{ t('host') }}</span>
                  <strong>{{ target.host }}</strong>
                </div>
                <div class="chip-row">
                  <code v-for="(value, key) in target.settings" :key="key">{{ key }}={{ value }}</code>
                </div>
              </article>
            </div>

            <section v-if="deploymentRun" class="result-section preview-session-panel" aria-labelledby="deployment-run-title">
              <div class="section-heading compact">
                <div>
                  <p class="eyebrow">{{ deploymentRun.id }}</p>
                  <h3 id="deployment-run-title">{{ t('deploymentRun') }}</h3>
                </div>
                <div class="toolbar-actions">
                  <span class="status-badge" :data-status="deploymentRun.status">{{ statusLabel(deploymentRun.status) }}</span>
                  <button v-if="deploymentRun.status === 'running'" class="secondary-action" type="button" @click="stopDeployment">{{ t('stopDeployment') }}</button>
                </div>
              </div>
              <div class="stats-grid">
                <article>
                  <span>{{ t('deploymentUrl') }}</span>
                  <strong><a :href="deploymentRun.url" target="_blank" rel="noreferrer">{{ deploymentRun.url }}</a></strong>
                </article>
                <article>
                  <span>{{ t('deployTarget') }}</span>
                  <strong>{{ deploymentRun.targetName }}</strong>
                </article>
                <article>
                  <span>{{ t('previewRuntime') }}</span>
                  <strong>{{ deploymentRun.runtime }}</strong>
                </article>
                <article>
                  <span>{{ t('previewPort') }}</span>
                  <strong>{{ deploymentRun.port }}</strong>
                </article>
                <article>
                  <span>{{ t('previewPid') }}</span>
                  <strong>{{ deploymentRun.pid }}</strong>
                </article>
                <article>
                  <span>{{ t('files') }}</span>
                  <strong>{{ deploymentRun.fileCount }}</strong>
                </article>
              </div>
              <div class="template-compat">
                <span>{{ t('previewCommand') }}</span>
                <strong>{{ deploymentRun.command.join(' ') }}</strong>
              </div>
              <div class="template-compat">
                <span>{{ t('artifactPath') }}</span>
                <strong>{{ deploymentRun.artifactPath }}</strong>
              </div>
              <iframe v-if="deploymentRun.status === 'running'" class="preview-frame" :src="deploymentRun.url" :title="t('deploymentRun')" />
              <div class="section-heading compact">
                <div>
                  <p class="eyebrow">{{ t('jobLogs') }}</p>
                  <h3>{{ t('deploymentLogs') }}</h3>
                </div>
                <button class="secondary-action" type="button" @click="refreshDeploymentLogs">{{ t('refresh') }}</button>
              </div>
              <pre class="log-output">{{ deploymentLogs }}</pre>
            </section>
          </div>

          <div class="stats-grid">
            <article>
              <span>{{ t('tableCount') }}</span>
              <strong>{{ assetSchema?.tables.length ?? 0 }}</strong>
            </article>
            <article>
              <span>{{ t('migrationPath') }}</span>
              <strong>{{ assetSchema?.migrationPath ?? '-' }}</strong>
            </article>
          </div>

          <div class="asset-grid">
            <article v-for="table in assetSchema?.tables ?? []" :key="table.name" class="asset-card">
              <header class="asset-card-header">
                <div>
                  <p class="eyebrow">{{ t('mysqlSchema') }}</p>
                  <h3>{{ table.name }}</h3>
                </div>
                <span class="status-badge">{{ table.columns.length }} {{ t('columns') }}</span>
              </header>
              <p>{{ table.purpose }}</p>
              <div class="chip-row">
                <code v-for="column in table.columns" :key="column">{{ column }}</code>
              </div>
              <div class="template-compat">
                <span>{{ t('indexes') }}</span>
                <strong>{{ table.indexes.length ? table.indexes.join(' / ') : t('noneSelected') }}</strong>
              </div>
            </article>
          </div>
        </section>
      </div>

      <div v-else-if="activeView === 'runs'" class="management-view">
        <section class="panel management-panel" aria-labelledby="runs-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('auditTrail') }}</p>
              <h2 id="runs-title">{{ t('generationRecords') }}</h2>
            </div>
            <button class="secondary-action" type="button" @click="refreshGenerationRecords">{{ t('refresh') }}</button>
          </div>

          <div class="stats-grid">
            <article>
              <span>{{ t('generationRecords') }}</span>
              <strong>{{ generationStats.runs }}</strong>
            </article>
            <article>
              <span>{{ t('files') }}</span>
              <strong>{{ generationStats.files }}</strong>
            </article>
          </div>

          <div v-if="generationRecords.length" class="records-table" role="table" :aria-label="t('generationRecords')">
            <div class="records-row records-head" role="row">
              <span role="columnheader">{{ t('projectName') }}</span>
              <span role="columnheader">{{ t('projectType') }}</span>
              <span role="columnheader">{{ t('delivery') }}</span>
              <span role="columnheader">{{ t('files') }}</span>
              <span role="columnheader">{{ t('createdAt') }}</span>
              <span role="columnheader">{{ t('status') }}</span>
            </div>
            <div v-for="record in generationRecords" :key="record.id" class="records-row" role="row">
              <strong role="cell">{{ record.name }}</strong>
              <span role="cell">{{ record.template }}</span>
              <span role="cell">{{ modeLabel(record.mode) }}</span>
              <span role="cell">{{ record.fileCount }}</span>
              <span role="cell">{{ formatRecordDate(record.createdAt) }}</span>
              <span role="cell" class="status-badge" :data-status="record.status">{{ statusLabel(record.status) }}</span>
            </div>
          </div>
          <div v-else class="empty-state compact-empty">
            <p class="eyebrow">{{ t('ready') }}</p>
            <h3>{{ t('noGenerationRecords') }}</h3>
            <p>{{ t('noGenerationRecordsDescription') }}</p>
          </div>
        </section>
      </div>

      <div v-else-if="activeView === 'settings'" class="management-view">
        <section class="panel management-panel" aria-labelledby="settings-title">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ t('commercialEdition') }}</p>
              <h2 id="settings-title">{{ t('commercialArchitecture') }}</h2>
            </div>
            <span>{{ t('qualityFirst') }}</span>
          </div>

          <section class="platform-console" aria-labelledby="platform-access-title">
            <div class="panel-heading compact-heading">
              <div>
                <p class="eyebrow">{{ t('platformAccess') }}</p>
                <h3 id="platform-access-title">{{ t('platformIdentity') }}</h3>
              </div>
              <span>{{ platformSession ? t('platformSignedIn') : t('platformSignedOut') }}</span>
            </div>

            <form v-if="!platformSession" class="platform-login" @submit.prevent="loginPlatform">
              <label class="field">
                <span>{{ t('email') }}</span>
                <input v-model="authForm.email" type="email" name="email" autocomplete="username" required />
              </label>
              <label class="field">
                <span>{{ t('password') }}</span>
                <input v-model="authForm.password" type="password" name="password" autocomplete="current-password" required />
              </label>
              <button class="primary-action" type="submit" :disabled="isAuthLoading">
                {{ isAuthLoading ? t('generating') : t('login') }}
              </button>
            </form>

            <div v-else class="platform-stack">
              <div class="stats-grid">
                <article>
                  <span>{{ t('users') }}</span>
                  <strong>{{ platformStats.users }}</strong>
                </article>
                <article>
                  <span>{{ t('roles') }}</span>
                  <strong>{{ platformStats.roles }}</strong>
                </article>
                <article>
                  <span>{{ t('permissions') }}</span>
                  <strong>{{ platformStats.permissions }}</strong>
                </article>
                <article>
                  <span>{{ t('auditEvents') }}</span>
                  <strong>{{ platformStats.audits }}</strong>
                </article>
              </div>

              <div class="template-compat">
                <span>{{ t('currentRole') }}</span>
                <strong>{{ platformSession.user.displayName }} · {{ platformSession.role.label }}</strong>
                <small>{{ t('expiresAt') }}: {{ formatRecordDate(platformSession.expiresAt) }}</small>
              </div>

              <div class="chip-row">
                <code v-for="permission in platformSession.permissions" :key="permission.code">{{ permission.code }}</code>
              </div>

              <div class="platform-actions">
                <button class="secondary-action" type="button" :disabled="isAuthLoading" @click="refreshPlatformConsole">{{ t('refresh') }}</button>
                <button class="secondary-action" type="button" :disabled="isAuthLoading" @click="logoutPlatform">{{ t('logout') }}</button>
              </div>

              <div v-if="platformUsers.length" class="records-table compact-records user-records" role="table" :aria-label="t('users')">
                <div class="records-row records-head" role="row">
                  <span role="columnheader">{{ t('users') }}</span>
                  <span role="columnheader">{{ t('email') }}</span>
                  <span role="columnheader">{{ t('roles') }}</span>
                  <span role="columnheader">{{ t('status') }}</span>
                  <span role="columnheader">{{ t('createdAt') }}</span>
                </div>
                <div v-for="user in platformUsers" :key="user.id" class="records-row" role="row">
                  <strong role="cell">{{ user.displayName }}</strong>
                  <span role="cell">{{ user.email }}</span>
                  <span role="cell">{{ user.roleId }}</span>
                  <span role="cell" class="status-badge" :data-status="user.status">{{ user.status }}</span>
                  <span role="cell">{{ formatRecordDate(user.createdAt) }}</span>
                </div>
              </div>
              <div v-else class="empty-state compact-empty">
                <p class="eyebrow">{{ t('ready') }}</p>
                <h3>{{ t('noUsers') }}</h3>
              </div>

              <div class="records-table compact-records role-records" role="table" :aria-label="t('roles')">
                <div class="records-row records-head" role="row">
                  <span role="columnheader">{{ t('roles') }}</span>
                  <span role="columnheader">{{ t('permissions') }}</span>
                  <span role="columnheader">{{ t('projectDescription') }}</span>
                </div>
                <div v-for="role in platformRoles" :key="role.id" class="records-row" role="row">
                  <strong role="cell">{{ role.label }}</strong>
                  <span role="cell">{{ listPreview(role.permissionCodes, 6) }}</span>
                  <span role="cell">{{ role.description }}</span>
                </div>
              </div>

              <div v-if="auditEvents.length" class="records-table compact-records audit-records" role="table" :aria-label="t('auditEvents')">
                <div class="records-row records-head" role="row">
                  <span role="columnheader">{{ t('actor') }}</span>
                  <span role="columnheader">{{ t('action') }}</span>
                  <span role="columnheader">{{ t('resource') }}</span>
                  <span role="columnheader">{{ t('outcome') }}</span>
                  <span role="columnheader">{{ t('createdAt') }}</span>
                  <span role="columnheader">{{ t('projectDescription') }}</span>
                </div>
                <div v-for="event in auditEvents" :key="event.id" class="records-row" role="row">
                  <strong role="cell">{{ event.actorEmail || '-' }}</strong>
                  <span role="cell">{{ event.action }}</span>
                  <span role="cell">{{ event.resourceType }} / {{ event.resourceId }}</span>
                  <span role="cell" class="status-badge" :data-status="event.outcome">{{ event.outcome }}</span>
                  <span role="cell">{{ formatRecordDate(event.createdAt) }}</span>
                  <span role="cell">{{ detailText(event.detail) }}</span>
                </div>
              </div>
              <div v-else class="empty-state compact-empty">
                <p class="eyebrow">{{ t('ready') }}</p>
                <h3>{{ t('noAuditEvents') }}</h3>
              </div>
            </div>

            <p v-if="authMessage" class="status-note" role="status">{{ authMessage }}</p>
          </section>

          <div class="architecture-grid">
            <article class="architecture-card">
              <strong>{{ t('assetModel') }}</strong>
              <p>{{ t('assetModelDescription') }}</p>
            </article>
            <article class="architecture-card">
              <strong>{{ t('macroPolicy') }}</strong>
              <p>{{ t('macroPolicyDescription') }}</p>
              <code>$M{brand.name}</code>
            </article>
            <article class="architecture-card">
              <strong>{{ t('qualityGate') }}</strong>
              <p>{{ t('qualityGateDescription') }}</p>
            </article>
            <article class="architecture-card">
              <strong>{{ t('deliveryPolicy') }}</strong>
              <p>{{ t('deliveryPolicyDescription') }}</p>
            </article>
          </div>
        </section>
      </div>

      <div class="sr-only" aria-live="polite">{{ liveMessage }}</div>
    </main>
  </div>
</template>
