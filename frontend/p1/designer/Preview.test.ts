// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { Window as HappyWindow } from 'happy-dom'
import { nextTick, type App } from 'vue'
import type { Router } from 'vue-router'
import { account, makeProject, projects, snapshot, type Project } from '../studio'
import { fetchProject, openAccount, writeProject } from '../repository'
import { makeNode } from './engine'

// 运行真实入口和路由守卫，仅用内存历史替代浏览器历史，仓库不访问业务接口。
let app: App
let router: Router
vi.mock('vue', async (original) => {
  const vue = await original<typeof import('vue')>()
  return { ...vue, createApp: (...args: Parameters<typeof vue.createApp>) => (app = vue.createApp(...args)) }
})
vi.mock('vue-router', async (original) => {
  const api = await original<typeof import('vue-router')>()
  return {
    ...api,
    createWebHashHistory() {
      const history = api.createMemoryHistory()
      history.push('/preview/saved')
      return history
    },
  }
})
vi.mock('../repository', async (original) => ({
  ...(await original<typeof import('../repository')>()),
  accountMode: true,
  openAccount: vi.fn(),
  fetchProject: vi.fn(),
  writeProject: vi.fn(),
}))

const saved: Project = {
  ...makeProject('作品', 0, 'cafe'),
  id: 'saved',
  revision: 2,
  pages: ['首页', '预约日历', '空页'],
  design: {
    schemaVersion: 1,
    variables: [{ key: 'Brand', value: '山间咖啡' }],
    pages: [
      {
        id: 'home',
        name: '首页',
        nodes: [
          { ...makeNode('heading'), text: '{{Brand}}', style: { fontSize: 30 }, mobile: { fontSize: 20 } },
          { ...makeNode('button'), text: '预约', href: '#calendar' },
        ],
      },
      { id: 'calendar', name: '预约日历', nodes: [] },
      { id: 'empty', name: '空页', nodes: [] },
    ],
  },
}
const root = document.createElement('div')
const style = document.createElement('style')
beforeAll(async () => {
  const { design, id, updated, ...summary } = saved
  vi.mocked(openAccount).mockResolvedValue({
    account: {
      user: { id: 'owner', displayName: '作者', status: 'active' },
      role: { id: 'editor', name: '编辑' },
      permissions: [{ code: 'builder.read' }, { code: 'builder.edit' }],
      expiresAt: '',
    },
    records: [{ id, revision: 2, updated, document: summary }],
  })
  vi.mocked(fetchProject).mockResolvedValue(snapshot(saved))
  // Vitest 跳过工作台 CSS，返回首页时 Naive UI 仍需读取真实的主题色。
  style.textContent = readFileSync(resolve(import.meta.dirname, '../studio.css'), 'utf8')
  document.head.append(style)
  root.id = 'app'
  document.body.append(root)
  await import('../main')
  router = app.config.globalProperties.$router
  await router.isReady()
  await nextTick()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await router.replace('/preview/saved')
})

afterAll(() => {
  app.unmount()
  root.remove()
  style.remove()
})

it('账号深链接加载完整作品，隔离工作台、编辑器和快捷键', () => {
  expect(projects.value[0].summaryOnly).toBeUndefined()
  expect(root.querySelector('.shell, .designer, .yk-canvas-design, [contenteditable]')).toBeNull()
  expect(root.querySelector('.yk-canvas-heading')?.textContent).toBe('山间咖啡')
  expect(document.title).toBe('首页 · 作品')
  for (const key of ['k', 's', 'z']) {
    const event = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  }
})

it('浏览器宽度变化实时切换，700px 仍使用移动样式', async () => {
  const original = window.innerWidth
  function resize(width: number) {
    const { happyDOM } = window as unknown as HappyWindow
    happyDOM.setViewport({ width })
    return nextTick()
  }
  try {
    await resize(700)
    expect(root.querySelector<HTMLElement>('.yk-canvas-heading')?.style.fontSize).toBe('20px')
    await resize(701)
    expect(root.querySelector<HTMLElement>('.yk-canvas-heading')?.style.fontSize).toBe('30px')
  } finally {
    await resize(original)
  }
})

it('切页、后退和前进均回顶，旧版预约只在副本中迁移且切页不再读写项目', async () => {
  const scroll = vi.spyOn(window, 'scrollTo')
  async function step(action: () => void, path: string) {
    scroll.mockClear()
    action()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(path))
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ top: 0, left: 0 }))
  }
  await step(
    () => root.querySelector<HTMLButtonElement>('[aria-label="预约"]')!.click(),
    '/preview/saved/calendar',
  )
  expect(root.querySelectorAll('.booking-preview')).toHaveLength(1)
  await step(() => router.back(), '/preview/saved')
  expect(root.querySelector('.booking-preview')).toBeNull()
  await step(() => router.forward(), '/preview/saved/calendar')
  expect(document.title).toBe('预约日历 · 作品')
  expect(projects.value[0]).toEqual(saved)
  expect(fetchProject).not.toHaveBeenCalled()
  expect(writeProject).not.toHaveBeenCalled()
})

it('编排跳到空页仍显示当前提示，手动返回后清空', async () => {
  const home = projects.value[0].design!.pages[0]
  home.nodes.push({
    ...makeNode('button'),
    text: '完成',
    href: '',
    steps: [
      { action: 'notice', target: '已完成' },
      { action: 'navigate', target: 'empty' },
    ],
  })
  try {
    await nextTick()
    root.querySelector<HTMLButtonElement>('[aria-label="完成"]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/preview/saved/empty'))
    expect(root.querySelector('.preview-empty')).not.toBeNull()
    expect(document.querySelector('.yk-flow-copy')?.textContent).toBe('已完成')
    await router.push('/preview/saved')
    await nextTick()
    expect(document.querySelector('.yk-flow-copy')).toBeNull()
  } finally {
    home.nodes.pop()
  }
})

it('失效页面和空页均可返回作品首页', async () => {
  for (const pageId of ['missing', 'empty']) {
    await router.push('/preview/saved/' + pageId)
    expect(root.querySelector('.yk-canvas-surface')).toBeNull()
    expect(root.querySelector('.preview-empty a')?.getAttribute('href')).toBe('/preview/saved')
  }
})

it('不能通过预览绕过设计权限、归档和文档校验，也不为未设计项目生成内容', async () => {
  const owner = account.value!
  try {
    account.value = { ...owner, permissions: [{ code: 'builder.read' }] }
    await nextTick()
    expect(root.textContent).toContain('没有此操作权限')
    account.value = owner
    const invalid: Partial<Project>[] = [
      { archived: true },
      { design: undefined },
      { design: { schemaVersion: 2, pages: [] } },
    ]
    for (const patch of invalid) {
      projects.value[0] = { ...saved, ...patch }
      await nextTick()
      expect(root.querySelector('.preview-empty')).not.toBeNull()
      expect(root.textContent).not.toContain('山间咖啡')
    }
    expect(writeProject).not.toHaveBeenCalled()
  } finally {
    account.value = owner
    projects.value[0] = snapshot(saved)
  }
})

it('账号列表外的项目沿用设计器守卫，返回工作台且不发起越权读取', async () => {
  await router.push('/preview/unknown/home')
  expect(router.currentRoute.value.name).toBe('home')
  expect(root.querySelector('.project-preview')).toBeNull()
  expect(document.title).toBe('工作台 · YK Studio')
  expect(fetchProject).not.toHaveBeenCalled()
})
