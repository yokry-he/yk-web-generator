// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createMemoryHistory, createRouter, useRoute } from 'vue-router'
import { expect, it, vi } from 'vitest'
import { useApi } from '../composables/useApi'
import { createWorkspaceOperations } from '../features/workspace/operations'
import { workspaceContextKey, type WorkspaceContext } from '../features/workspace/workspaceContext'
import type { Blueprint, ProjectRecord } from '../types'
import ProjectsView from './ProjectsView.vue'

const records = [
  { id: 'one', name: '晨报', templateLabel: 'Editorial', frontend: 'Vue', backend: 'Go' },
  { id: 'two', name: 'Archive', templateLabel: 'Gallery', frontend: 'React', backend: 'Python' },
].map(project => ({ ...project, updatedAt: '2026-01-01' } as ProjectRecord))

const blueprintFor = (id: string) => ({
  id, name: '详情：' + id, template: { label: '模板' }, files: [], quality: [],
} as unknown as Blueprint)

async function render(getProjects = vi.fn(async () => records), project = '', getProjectBlueprint = vi.fn(async (id: string) => blueprintFor(id))) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'projects', path: '/projects', component: ProjectsView }, { path: '/generator', component: {} }],
  })
  await router.push({ name: 'projects', query: { type: 'source', ...(project && { project }) } })
  const api = { ...useApi(), getProjects, getProjectBlueprint, getProjectArtifacts: vi.fn() }
  const blueprint = ref<Blueprint | null>(null)
  const error = ref('')
  const t = (key: string) => key
  const operations = createWorkspaceOperations({ api, blueprint, error, t, liveMessage: ref('') })
  // 与工作台进入源码路由时一样，列表请求可能已在进行。
  void operations.ensureProjectsLoaded()
  const wrapper = mount(ProjectsView, { global: {
    plugins: [router, { install(app) {
      app.provide(workspaceContextKey, {
        ...operations, router, route: app.runWithContext(useRoute), blueprint, error, t,
        localizeExact: (value: string) => value, formatRecordDate: (value: string) => value,
      } as unknown as WorkspaceContext)
    } }],
  } })
  return { wrapper, router, getProjects, getProjectBlueprint }
}

it('searches source rows without changing the selected route or refetching its detail', async () => {
  const { wrapper, router, getProjects, getProjectBlueprint } = await render(undefined, 'one')
  await flushPromises()
  const input = wrapper.get('input')
  for (const query of ['  arCH  ', 'Gallery', 'react', 'PYTH']) {
    await input.setValue(query)
    expect(wrapper.findAll('article h3').map(row => row.text())).toEqual(['Archive'])
  }
  await input.setValue('没有这个项目')
  expect(wrapper.text()).toContain('studio.projectSearch.noMatches')
  expect(wrapper.text()).not.toContain('noProjects')
  expect(wrapper.get('#project-detail').text()).toBe('详情：one')
  expect(router.currentRoute.value.query).toEqual({ type: 'source', project: 'one' })
  await input.setValue('')
  expect(wrapper.get('article[data-selected="true"] h3').text()).toBe('晨报')
  expect(getProjects).toHaveBeenCalledTimes(1)
  expect(getProjectBlueprint.mock.calls).toEqual([['one']])
  await input.setValue('react')
  const link = wrapper.get('article a')
  expect(link.attributes('href')).toContain('project=two')
  expect(link.attributes('aria-label')).toContain('Archive')
  await link.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query.project).toBe('two')
  expect(wrapper.get('#project-detail').text()).toBe('详情：two')
  wrapper.unmount()
})

it('allows the same blueprint link to retry after the first open failed', async () => {
  const load = vi.fn(async (id: string) => blueprintFor(id)).mockRejectedValueOnce(new Error('详情暂不可用'))
  const { wrapper, router } = await render(undefined, '', load)
  await flushPromises()
  const link = wrapper.get('article a')
  await link.trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('详情暂不可用')
  await link.trigger('click')
  await flushPromises()
  expect(load).toHaveBeenCalledTimes(2)
  expect(router.currentRoute.value.query.project).toBe('one')
  expect(wrapper.get('#project-detail').text()).toBe('详情：one')
  wrapper.unmount()
})

it('shows loading, failure and a truly empty library, including after a manual refresh', async () => {
  let reject!: (reason: Error) => void
  const getProjects = vi.fn<() => Promise<ProjectRecord[]>>()
    .mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    .mockResolvedValueOnce([])
  const { wrapper } = await render(getProjects)
  expect(wrapper.text()).toContain('studio.loading')
  expect(wrapper.text()).not.toContain('noProjects')
  reject(new Error('加载失败'))
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('加载失败')
  expect(wrapper.text()).not.toContain('noProjects')
  expect(wrapper.text()).not.toContain('studio.projectSearch.noMatches')
  await wrapper.get('button[aria-label="refresh"]').trigger('click')
  await flushPromises()
  expect(getProjects).toHaveBeenCalledTimes(2)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(wrapper.text()).toContain('noProjects')
  wrapper.unmount()
})

it('pages source projects, searches the whole library and reveals a deep-linked row', async () => {
  const many = Array.from({ length: 19 }, (_, i) => ({...records[0]!, id: String(i), name: 'Project ' + i}))
  const {wrapper} = await render(vi.fn(async () => many),'18')
  await flushPromises()
  expect(wrapper.findAll('article')).toHaveLength(3)
  expect(wrapper.get('article[data-selected="true"] h3').text()).toBe('Project 18')
  await wrapper.get('[role="searchbox"]').setValue('Project 4')
  expect(wrapper.findAll('article h3').map(row=>row.text())).toEqual(['Project 4'])
  expect(wrapper.get('#project-detail').text()).toBe('详情：18')
  await wrapper.get('[role="searchbox"]').setValue('')
  expect(wrapper.findAll('article')).toHaveLength(8)
  wrapper.unmount()
})
