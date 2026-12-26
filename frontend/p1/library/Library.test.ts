// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import { h, nextTick } from 'vue'
import { NDialogProvider, NMessageProvider } from 'naive-ui'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import Library from '../Library.vue'
import { makeProject, session } from '../studio'
import zh from '../zh.json'
import en from '../en.json'

let view: ReturnType<typeof mount>

async function renderHome(count: number) {
  session.value.space = 'demo'
  session.value.demo = Array.from({ length: count }, (_, i) => makeProject('示例' + i, 0, 'cafe', i))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: Library },
      { path: '/projects', name: 'projects', component: Library },
      { path: '/project/:id', name: 'project', component: Library },
      { path: '/create', name: 'create', component: Library },
    ],
  })
  await router.push('/')
  const i18n = createI18n({ legacy: false, locale: 'zh', messages: { zh, en } })
  view = mount(NMessageProvider, {
    global: { plugins: [router, i18n], stubs: { HomeComposer: true, Cover: true } },
    slots: { default: () => h(NDialogProvider, null, { default: () => h(Library) }) },
  })
  return { router, i18n }
}

const initialLook = session.value.look
afterEach(() => {
  view?.unmount()
  session.value.look = initialLook
})

it('首页按项目 ID 分组，查询与切换视图不会重复或隐藏最近项目', async () => {
  const { router, i18n } = await renderHome(7)
  const links = view.findAll('.gallery-link')
  expect(new Set(links.map((link) => link.attributes('href'))).size).toBe(7)
  expect(view.findAll('.recent .gallery-link')).toHaveLength(3)
  const input = view.get('input[aria-label="搜索其他项目"]')
  await input.setValue('示例0')
  expect(view.text()).toContain('没有匹配的项目')
  expect(view.findAll('.recent .gallery-link')).toHaveLength(3)
  await input.setValue('示例6')
  expect(view.findAll('.gallery-link')).toHaveLength(4)
  await view.get('[aria-label="列表视图"]').trigger('click')
  expect(view.findAll('.recent .gallery-link')).toHaveLength(3)
  expect(view.get('table').text()).toContain('示例6')
  await router.push('/projects')
  await nextTick()
  expect(view.findAll('.project-link')).toHaveLength(7)
  expect(view.find('.recent').exists()).toBe(false)
  i18n.global.locale.value = 'en'
  await nextTick()
  expect(view.text()).toContain(en.projectKinds[0])
})

it('最近项目覆盖整个工作区时不展示空的其他项目分区', async () => {
  await renderHome(2)
  expect(view.findAll('.gallery-link')).toHaveLength(2)
  expect(view.find('.library-controls').exists()).toBe(false)
})

it('空工作区提供六种创建入口', async () => {
  await renderHome(0)
  expect(view.text()).toContain(zh.start)
  expect(view.findAll('a.project-card')).toHaveLength(6)
  expect(view.find('.recent').exists()).toBe(false)
})

it('轮播只激活当前卡，切换后保留项目，归档后移除失效入口', async () => {
  session.value.look = { ...session.value.look, motion: 'reduce' }
  await renderHome(3)
  const active = () => view.get('.recent [data-current="true"] .project-link').attributes('aria-label')
  await view.get('[aria-label="上一个项目"]').trigger('click')
  expect(active()).toContain('示例2')
  await view.get('[aria-label="下一个项目"]').trigger('click')
  expect(active()).toContain('示例0')
  await view.get('.recent').trigger('keydown', { key: 'ArrowRight' })
  expect(active()).toContain('示例1')
  session.value.demo[0].archived = true
  await nextTick()
  expect(active()).toContain('示例1')
  session.value.demo[1].archived = true
  await nextTick()
  expect(view.find('.yk-orbit').exists()).toBe(false)
  expect(view.get('.recent .project-link').attributes('aria-label')).toContain('示例2')
})
