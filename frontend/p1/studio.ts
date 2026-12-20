import { computed, ref, shallowRef, watch } from 'vue'
import { accountMode, fetchProject, openAccount, ProjectError, unpack, writeProject } from './repository'
import { cachePrevious } from './history/local'
import type { DesignDoc } from './designer/model'
import type { PublicSession } from '../src/features/auth/types'
import { authSession } from '../src/features/auth/session'
import {
  IconHome,
  IconFolder,
  IconStar,
  IconApps,
  IconArchive,
  IconCalendar,
  IconBarChart,
  IconLayout,
  IconBook,
  IconLayers,
  IconDesktop,
  IconRobot,
  IconCommon,
  IconImage,
} from '@arco-design/web-vue/es/icon'

export const sections = [
  { key: 'home', path: '/', icon: IconHome },
  { key: 'projects', path: '/projects', icon: IconFolder },
  { key: 'saved', path: '/favorites', icon: IconStar },
  { key: 'resources', path: '/resources', icon: IconApps },
  { key: 'archive', path: '/archive', icon: IconArchive },
] as const
export const kinds = ['业务应用', '数据看板', '品牌官网', '管理系统', '内容社区', 'AI 工具']
export const marks = {
  cafe: [IconCalendar, '#975227', '#ffe8d4'],
  pulse: [IconBarChart, '#6945cf', '#ebe6ff'],
  form: [IconLayout, '#497145', '#e2f0da'],
  mountain: [IconImage, '#166f63', '#d8f4fb'],
  notes: [IconBook, '#a95615', '#fff0cf'],
  orbit: [IconLayers, '#3459cf', '#e0ecff'],
  docs: [IconRobot, '#a03b73', '#fbe1ed'],
  custom: [IconCommon, '#415fc2', '#e4ecff'],
  shop: [IconDesktop, '#187997', '#d8f4fb'],
} as const
export type Cover = keyof typeof marks
export type Project = {
  summaryOnly?: true
  revision?: number
  design?: DesignDoc
  id: string
  name: string
  kind: string
  cover: Cover
  goal: string
  pages: string[]
  roles: string[]
  rules: string
  data: string[]
  favorite: boolean
  archived: boolean
  updated: number
  lastOpen: number
  version: string
}

export const patterns = [
  {
    kind: kinds[0],
    goal: '顾客在线预约时间，到店后由店员核销，支持取消预约。',
    // 预约记录在日历内查看，店员后台由独立服务提供，不生成公开的空管理页。
    pages: ['首页', '预约日历', '预约须知'],
    roles: ['顾客', '店员'],
    data: ['时段', '预约记录'],
    rules: '同一时段的预约不能超出容量，取消后释放名额。',
  },
  {
    kind: kinds[1],
    goal: '按日期查看收入、访问趋势和渠道表现。',
    pages: ['数据概览', '渠道分析', '报表'],
    roles: ['分析师', '运营'],
    data: ['指标', '渠道'],
    rules: '报表只展示有权限的业务范围。',
  },
  {
    kind: kinds[2],
    goal: '展示品牌故事、产品系列和联系方式。',
    pages: ['首页', '产品系列', '关于我们', '联系'],
    roles: ['访客'],
    data: [],
    rules: '',
  },
  {
    kind: kinds[3],
    goal: '管理团队项目、任务分配和进度。',
    pages: ['概览', '项目清单', '任务详情', '成员'],
    roles: ['成员', '管理员'],
    data: ['项目', '任务', '成员'],
    rules: '只有管理员可以分配成员权限。',
  },
  {
    kind: kinds[4],
    goal: '发布文章，支持内容检索和分类浏览。',
    pages: ['文章', '分类', '文章详情'],
    roles: ['读者', '作者'],
    data: ['文章', '分类'],
    rules: '只有发布的文章对外可见。',
  },
  {
    kind: kinds[5],
    goal: '整理文档和常见问题，提供知识问答。',
    pages: ['对话', '知识库', '历史记录'],
    roles: ['使用者', '维护者'],
    data: ['文档', '会话'],
    rules: '回答须列出引用文档。',
  },
]

export const templates = [
  { name: '咖啡店预约', cover: 'cafe', index: 0 },
  { name: '运营数据看板', cover: 'pulse', index: 1 },
  { name: '家居品牌官网', cover: 'form', index: 2 },
  { name: '建筑事务所', cover: 'mountain', index: 2 },
  { name: '团队协作系统', cover: 'orbit', index: 3 },
  { name: '知识库助手', cover: 'docs', index: 5 },
] as const

// 项目为纯 JSON；浅拷贝的字段中可能仍有响应式对象，不能直接 structuredClone。
export function snapshot(p: Project): Project {
  return JSON.parse(JSON.stringify(p))
}
export function downloadProject(project: Project) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'studio-' + project.id + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function makeProject(
  name: string,
  index: number,
  cover: Cover,
  age = 0,
  version = '',
  favorite = false,
): Project {
  const updated = Date.now() - age * 60000
  const pattern = patterns[index]
  return {
    ...pattern,
    pages: [...pattern.pages],
    data: [...pattern.data],
    roles: [...pattern.roles],
    id: crypto.randomUUID(),
    name,
    cover,
    updated,
    version,
    favorite,
    archived: false,
    lastOpen: updated,
  }
}
function examples() {
  return [
    makeProject('Mori 咖啡预约', 0, 'cafe', 8, '', true),
    makeProject('Pulse 运营看板', 1, 'pulse', 46, 'v1.2', true),
    makeProject('Forma 家居官网', 2, 'form', 128, 'v2.0'),
    makeProject('Orbit 团队协作', 3, 'orbit', 262, ''),
    makeProject('山野建筑事务所', 2, 'mountain', 1250, 'v1.0', true),
    makeProject('灵感笔记', 4, 'notes', 2070),
    makeProject('知语 AI 助手', 5, 'docs', 3520),
  ]
}
export const palettes = { paper: '#335cec', mint: '#007663', coral: '#ba4537', ink: '#95b3ff' }
export const defaults = { style: 'paper', layout: 'sidebar', density: 'comfortable', motion: 'auto' } as const
export type Look = {
  style: keyof typeof palettes
  layout: 'sidebar' | 'rail' | 'top'
  density: 'comfortable' | 'compact'
  motion: 'auto' | 'reduce'
}
export type Space = 'demo' | 'personal'
export type Draft = {
  title: string
  goal: string
  method: 'describe' | 'useTemplate' | 'custom' | 'blank'
  template: number
  kind: number
  step: number
  plan: Project | null
  baseline?: string
}
type Session = {
  space: Space
  demo: Project[]
  personal: Project[]
  look: Look
  drafts: Partial<Record<Space, Draft>>
  names: Record<Space, string>
}
const key = 'yk-p1-design-v1'
export const account = ref<PublicSession | null>(null)
export const canEdit = computed(
  () => !accountMode || !!account.value?.permissions.some((p) => p.code === 'builder.edit'),
)
export const bootError = ref('')
export const ready = ref(!accountMode)
export const saving = ref(false)
export const saveError = ref('')
export const storageError = ref(false)
export const localConflict = ref(false)
export const recoverProject = shallowRef<Project>()
// undefined 表示未能安全读取初始数据，不能用示例覆盖；null 表示已确认键不存在。
let lastLocal: string | null | undefined
export const loading = ref(false)
export const failedRoute = ref('')
function initial(): Session {
  if (accountMode)
    return {
      space: 'personal',
      demo: [],
      personal: [],
      look: { ...defaults },
      drafts: {},
      names: { demo: '示例工作区', personal: '个人工作区' },
    }
  try {
    const saved = localStorage.getItem(key)
    if (saved === null) lastLocal = null
    else {
      const result = JSON.parse(saved)
      if (
        result &&
        ['demo', 'personal'].includes(result.space) &&
        Array.isArray(result.demo) &&
        Array.isArray(result.personal) &&
        result.look &&
        result.names &&
        result.drafts
      ) {
        lastLocal = saved
        return result
      }
      storageError.value = true
    }
  } catch {
    storageError.value = true
  }
  return {
    space: 'demo',
    demo: examples(),
    personal: [],
    look: { ...defaults },
    drafts: {},
    names: { demo: '示例工作区', personal: '个人工作区' },
  }
}
export const session = ref(initial())
export const projects = computed(() => session.value[session.value.space])
export const draft = computed(() => session.value.drafts[session.value.space])
export const active = computed(() => projects.value.filter((p) => !p.archived))
export const recent = computed(() =>
  active.value
    .slice()
    .sort((a, b) => b.lastOpen - a.lastOpen)
    .slice(0, 3),
)
export const starred = computed(() => active.value.filter((p) => p.favorite))
export const pending = ref<Look | null>(null)
export const look = computed(() => pending.value ?? session.value.look)
function accountKey() {
  return 'yk-studio-settings-v1:' + account.value!.user.id
}
export async function bootstrap() {
  try {
    const result = await openAccount()
    if (!result) return
    account.value = result.account
    session.value.personal = result.records.map((item) => ({ ...unpack(item), summaryOnly: true }))
    // 只还原该账户的偏好和未提交的新建步骤，已创建项目始终以服务器为准。
    try {
      const value = (lastLocal = localStorage.getItem(accountKey()))
      if (value) {
        const saved = JSON.parse(value)
        if (saved.look && Object.hasOwn(palettes, saved.look.style)) session.value.look = saved.look
        if (saved.name) session.value.names.personal = saved.name
        if (saved.draft) session.value.drafts.personal = saved.draft
        for (const project of projects.value) project.lastOpen = saved.opened?.[project.id] ?? project.updated
      }
    } catch {
      storageError.value = true
    }
    ready.value = true
  } catch (error) {
    bootError.value = error instanceof ProjectError ? error.message : 'unavailable'
  }
}

export function onFailure(error: unknown) {
  saveError.value = error instanceof ProjectError ? error.message : 'writeFailed'
  if (accountMode && saveError.value === 'expired') {
    ready.value = false
    bootError.value = 'expired'
    account.value = null
    session.value.personal = []
    session.value.drafts = {}
  }
}
export async function openProject(id: string) {
  const cached = projects.value.find((p) => p.id === id)
  if (!cached?.summaryOnly) return cached
  try {
    const full = await fetchProject(cached)
    const index = projects.value.indexOf(cached)
    if (index !== -1 && ready.value) projects.value[index] = full
    return projects.value.find((p) => p.id === id)
  } catch (error) {
    onFailure(error)
    return undefined
  }
}
export async function persist(project: Project) {
  if (saving.value || !canEdit.value) return false
  saving.value = true
  saveError.value = ''
  try {
    const next = accountMode ? await writeProject(project) : project
    // 本机先在独立列表中组装整份会话，写入成功后才让项目页和设计器看到新版本。
    const list = accountMode ? projects.value : projects.value.slice()
    const index = list.findIndex((p) => p.id === next.id)
    const previous = list[index]
    if (index < 0) list.unshift(next)
    else list[index] = next
    if (!accountMode) {
      const { space } = session.value
      const error = writeLocal({ ...session.value, [space]: list })
      if (error) {
        saveError.value = error
        return false
      }
      session.value[space] = list
      if (previous) cachePrevious(space, snapshot(previous))
    }
    return true
  } catch (error) {
    onFailure(error)
    return false
  } finally {
    saving.value = false
  }
}
// 恢复只能新建。文件选择与写入都可能跨越会话变化，目标以打开抽屉时的身份为准。
export function recoveryDestination(baseline: Project) {
  const space = session.value.space
  const owner = account.value?.user.id
  function current() {
    if (!ready.value || session.value.space !== space || !projects.value.includes(baseline)) return false
    if (!accountMode) return true
    const live = authSession.state.value.session
    return !!owner && owner === account.value?.user.id && owner === live?.user.id &&
      live.permissions.some(p => p.code === 'builder.read')
  }
  function writable() {
    return current() && canEdit.value &&
      (!accountMode || !!authSession.state.value.session?.permissions.some(p => p.code === 'builder.edit'))
  }
  async function create(draft: Project) {
    if (!writable()) throw new ProjectError('denied')
    if (saving.value || localConflict.value || projects.value.some(p => p.id === draft.id))
      throw new ProjectError('conflict')
    if (draft.summaryOnly || draft.revision !== undefined) throw new ProjectError('invalidProject')
    if (!accountMode) {
      // 本机 persist 从检查到写入无异步间隙，沿用原有跨标签冲突和容量保护。
      if (!(await persist(draft))) throw new ProjectError(saveError.value || 'writeFailed')
      return
    }
    saving.value = true
    saveError.value = ''
    try {
      // 不走通用的按 ID 替换分支。revision 缺省时仓库只发 0，服务端原子判定新建。
      const saved = await writeProject(draft)
      if (!writable()) throw new ProjectError('denied')
      if (saved.id !== draft.id || saved.revision !== 1 || projects.value.some(p => p.id === saved.id))
        throw new ProjectError('conflict')
      projects.value.unshift(saved)
    } catch (error) {
      if (error instanceof ProjectError && error.message === 'expired' && account.value?.user.id === owner)
        onFailure(error)
      throw error
    } finally {
      saving.value = false
    }
  }
  return { current, writable, create }
}

function writeLocal(value: object) {
  if (lastLocal === undefined || (accountMode && storageError.value)) return 'localError'
  if (localConflict.value) return 'conflict'
  try {
    const store = accountMode ? accountKey() : key
    const serialized = JSON.stringify(value)
    // 写满后仍保留上次成功的基线。重试和最近打开时间等自动写入都必须重新比对。
    const current = localStorage.getItem(store)
    if (
      current !== lastLocal &&
      (!accountMode ||
        JSON.stringify(JSON.parse(current || '{}').draft) !== JSON.stringify(JSON.parse(lastLocal || '{}').draft))
    ) {
      storageError.value = false
      localConflict.value = true
      return 'conflict'
    }
    // 项目提交也会触发深度监听；同一份快照不再写第二次。
    if (serialized !== current) localStorage.setItem(store, serialized)
    lastLocal = serialized
    storageError.value = false
    return ''
  } catch {
    storageError.value = true
    return 'writeFailed'
  }
}
watch(
  () =>
    accountMode
      ? ready.value && {
          look: session.value.look,
          name: session.value.names.personal,
          draft: draft.value,
          opened: Object.fromEntries(projects.value.map((p) => [p.id, p.lastOpen])),
        }
      : session.value,
  (value) => {
    if (value) writeLocal(value)
  },
  { deep: true, immediate: true },
)

export function ago(timestamp: number) {
  const minutes = Math.floor((Date.now() - timestamp) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return minutes + ' 分钟前'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前'
  return Math.floor(minutes / 1440) + ' 天前'
}
export function projectLink(id: string) {
  return { name: 'project', params: { id } }
}
