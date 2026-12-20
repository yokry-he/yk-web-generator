// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { authSession } from '../../src/features/auth/session'
import { projectDocument } from '../repository'
import { account, makeProject, projects, ready, session, type Project } from '../studio'
import { createHistory } from './engine'
import { decodeMedia } from './mediaImage'
import type { Command, DesignDoc } from './model'
import ProjectComponentBrowser from './ProjectComponentBrowser.vue'

// 使用真实 repository 做路径、账号和响应校验，网络只到当前用例的 fetch 替身。
vi.hoisted(() => { document.documentElement.dataset.studio = 'account' })
vi.mock('./mediaImage', () => ({ decodeMedia: vi.fn() }))
const request = vi.fn<typeof fetch>()
const target: DesignDoc = {
  schemaVersion: 2, variables: [{ key: 'brand', value: '本地' }],
  pages: [{ id: 'home', name: '首页', nodes: [] }],
}
const source: DesignDoc = {
  schemaVersion: 1, variables: [{ key: 'brand', value: '外部' }, { key: 'unused', value: '无关' }],
  pages: [{ id: 'dest', name: '案例', nodes: [
    { id: 'cta', name: '入口', text: '{{brand}}', href: '#dest', kind: 'button', reusable: true, children: [], style: {} },
    { id: 'other', kind: 'text', text: '无关正文', style: {}, children: [] },
    { id: 'caption', kind: 'heading', text: '标题组件', reusable: true, style: {}, children: [] },
  ] }],
}
function project(id: string, design?: DesignDoc): Project {
  return {
    ...makeProject('项目 ' + id, 0, 'custom'), id, revision: 2,
    design, pages: design?.pages.map((p) => p.name) ?? ['首页'],
  }
}
const current = project('target', target)
function accept(id: string) {
  return authSession.accept({
    user: { id, displayName: '测试', status: 'active' }, role: { id: 'test', name: '测试角色' },
    permissions: [{ code: 'builder.read' }, { code: 'builder.edit' }], expiresAt: '2099-01-01', csrfToken: '',
  })
}
function response(p: Project) {
  return Response.json({ id: p.id, revision: 5, updated: p.updated, document: projectDocument(p) })
}
beforeEach(() => {
  vi.stubGlobal('fetch', request)
  account.value = accept('owner')
  ready.value = true
  session.value.space = 'personal'
  session.value.demo = [project('elsewhere', source)]
  session.value.personal = [
    current, { ...project('a'), summaryOnly: true }, { ...project('b'), summaryOnly: true },
    { ...project('archived', source), archived: true },
  ]
})
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  document.body.replaceChildren()
})

function open() {
  const view = mount(ProjectComponentBrowser, {
    attachTo: document.body,
    props: { doc: target, page: target.pages[0], project: current, assets: {}, locked: false },
    global: { stubs: { LibraryPreview: true } },
  })
  async function choose(id: string, index = 0) {
    view.findAllComponents(NSelect)[index].vm.$emit('update:value', id)
    await flushPromises()
  }
  const copy = () => view.get<HTMLButtonElement>('.saved-review button')
  return { view, choose, copy }
}

it('仅选中后读取单份账号快照，映射后复制一次，保留来源摘要、上次访问和本地值', async () => {
  const before = JSON.stringify(projects.value)
  const original = project('a', source)
  request.mockResolvedValueOnce(response(original))
  const { view, choose, copy } = open()
  expect(view.getComponent(NSelect).props('options')?.map((v) => v.value)).toEqual(['a', 'b'])
  for (const id of ['elsewhere', 'archived', 'target', 'unknown']) await choose(id)
  expect(request).not.toHaveBeenCalled()
  await choose('a')
  expect(request).toHaveBeenCalledOnce()
  const [url, init] = request.mock.calls[0]
  expect(url).toBe('/api/studio/projects/a')
  expect(new Headers(init?.headers).get('X-Studio-Account')).toBe('owner')
  expect(view.text()).toContain('已保存组件 · 2 个')
  expect(view.text()).toContain('请选择「案例」对应的页面')
  expect(copy().element.disabled).toBe(true)
  await choose('home', 2)
  expect(view.text()).toContain('brand_2')
  expect(view.emitted('apply')).toBeUndefined()
  await view.setProps({ locked: true })
  expect(copy().element.disabled).toBe(true)
  await view.setProps({ locked: false })
  await copy().trigger('click')
  const commands = view.emitted<[Command]>('apply')!
  expect(commands).toHaveLength(1)
  expect(commands[0][0].type).toBe('batch')
  const history = createHistory(target)
  history.dispatch('home', commands[0][0])
  expect(history.doc.pages[0].nodes).toHaveLength(1)
  expect(history.doc.pages[0].nodes[0]).toMatchObject({
    id: expect.not.stringMatching(/^cta$/), reusable: true, href: '#home', text: '{{brand_2}}',
  })
  expect(history.doc.variables).toEqual([...target.variables!, { key: 'brand_2', value: '外部' }])
  history.undo()
  expect(history.canUndo).toBe(false)
  expect(history.doc).toBe(target)
  history.redo()
  expect(history.doc.pages[0].nodes).toHaveLength(1)
  expect(JSON.stringify(projects.value)).toBe(before)
  expect(request).toHaveBeenCalledOnce()
})

it('切换来源时忽略迟到响应，切换组件不重复下载，切换账号立即撤去预览与项目清单', async () => {
  let resolve!: (response: Response) => void
  request.mockReturnValueOnce(new Promise((done) => { resolve = done }))
    .mockResolvedValueOnce(response(project('b', source)))
  const { view, choose } = open()
  await choose('a')
  expect(view.text()).toContain('正在读取')
  await choose('b')
  await choose('caption', 1)
  resolve(response(project('a')))
  await flushPromises()
  expect(view.getComponent({ name: 'LibraryPreview' }).props('node').id).toBe('caption')
  expect(request).toHaveBeenCalledTimes(2)
  accept('different')
  await flushPromises()
  expect(view.findComponent(NSelect).exists()).toBe(false)
  expect(view.find('.saved-review').exists()).toBe(false)
  expect(view.emitted('apply')).toBeUndefined()
})

it('无设计稿、已归档、返回错误项目、拒绝访问均不能复制，可重试当前项目', async () => {
  request.mockResolvedValueOnce(response(project('a')))
    .mockResolvedValueOnce(response({ ...project('b', source), archived: true }))
    .mockResolvedValueOnce(response(project('a', source)))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(response(project('b', source)))
  const { view, choose } = open()
  await choose('a')
  expect(view.text()).toContain('暂无已保存')
  await choose('b')
  const retry = async () => {
    await view.get('[aria-label="重新加载来源项目"]').trigger('click')
    await flushPromises()
  }
  for (const message of ['无法读取来源项目', '内容无效', '无法读取来源项目']) {
    expect(view.text()).toContain(message)
    expect(view.find('.saved-review').exists()).toBe(false)
    await retry()
  }
  expect(view.find('.saved-review').exists()).toBe(true)
  expect(view.emitted('apply')).toBeUndefined()
})

it('服务端会话失效沿用工作台退出保护，不保留旧账号摘要', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 401 }))
  const { view, choose } = open()
  await choose('a')
  expect(account.value).toBeNull()
  expect(projects.value).toHaveLength(0)
  expect(view.findComponent(NSelect).exists()).toBe(false)
})

it('同 ID 的新来源不复用旧预览，迟到图片释放且不能覆盖新的页面映射', async () => {
  const design = structuredClone(source)
  const id = 'upload-' + crypto.randomUUID()
  design.media = [{ id, name: '背景', favorite: false, src: 'data:image/webp;base64,AQID' }]
  design.pages[0].nodes[0].style.backgroundImage = id
  const close = vi.fn()
  let finish!: (image: ImageBitmap) => void
  vi.mocked(decodeMedia).mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  request.mockResolvedValueOnce(response(project('a', design))).mockResolvedValueOnce(response(project('b', source)))
  const { view, choose, copy } = open()
  await choose('a')
  expect(view.text()).toContain('正在检查组件')
  await choose('b')
  await choose('home', 2)
  finish({ width: 100, height: 100, close } as unknown as ImageBitmap)
  await flushPromises()
  expect(close).toHaveBeenCalledOnce()
  expect(view.text()).toContain('0 张上传图片')
  expect(copy().element.disabled).toBe(false)
  session.value.space = 'demo'
  await flushPromises()
  expect(view.find('.saved-review').exists()).toBe(false)
  expect(view.emitted('apply')).toBeUndefined()
})

it('拒绝组件外链接，损坏图片不能预览，超预算禁用提交', async () => {
  const design = structuredClone(source)
  design.pages[0].nodes[0].href = 'https://example.invalid/'
  const id = 'upload-' + crypto.randomUUID()
  design.media = [{ id, name: '背景', favorite: false, src: 'data:image/webp;base64,AQID' }]
  design.pages[0].nodes[2].style.backgroundImage = id
  request.mockResolvedValueOnce(response(project('a', design))).mockResolvedValueOnce(response(project('b', source)))
  vi.mocked(decodeMedia).mockRejectedValueOnce(new DOMException('decode'))
  const { view, choose, copy } = open()
  await choose('a')
  expect(view.text()).toContain('外部链接')
  await choose('caption', 1)
  expect(view.text()).toContain('图片已损坏')
  expect(view.find('.saved-review').exists()).toBe(false)
  await choose('b')
  await choose('caption', 1)
  await view.setProps({ project: { ...current, rules: '长'.repeat(350000) } })
  expect(copy().element.disabled).toBe(true)
  expect(view.text()).toContain('保存空间不足')
})
