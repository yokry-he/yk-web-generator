// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { NDialogProvider, NDynamicTags, NMessageProvider } from 'naive-ui'
import { afterEach, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import Project from './Project.vue'
import { makeNode } from './designer/engine'
import { blankPage } from './designer/pages'
import * as studio from './studio'
import zh from './zh.json'

let view: ReturnType<typeof mount>
afterEach(() => {
  view.unmount()
  vi.restoreAllMocks()
})

async function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find((el) => el.textContent?.trim() === label)
  if (!button) throw new Error('未找到按钮：' + label)
  button.click()
  await nextTick()
}

async function edit(locked: boolean) {
  const [home, target] = ['首页', '活动'].map(blankPage)
  home.nodes.push({
    ...makeNode('section'), locked, children: [{ ...makeNode('button'), href: '#' + target.id }],
  })
  target.nodes.push(makeNode('text'))
  const project = studio.makeProject('蓝图测试', 0, 'custom')
  project.pages = [home.name, target.name]
  project.design = { schemaVersion: 2, pages: [home, target] }
  studio.session.value.demo = [project]
  const persist = vi.spyOn(studio, 'persist').mockResolvedValue(true)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Project },
      { path: '/project/:id', component: Project },
      { path: '/preview/:id', name: 'preview', component: Project },
    ],
  })
  await router.push('/project/' + project.id)
  const i18n = createI18n({ legacy: false, locale: 'zh', messages: { zh } })
  view = mount(NMessageProvider, {
    attachTo: document.body,
    global: { plugins: [router, i18n] },
    slots: { default: () => h(NDialogProvider, null, { default: () => h(Project) }) },
  })
  await click('编辑蓝图')
  const before = studio.snapshot(project)
  const tags = view.getComponent(NDynamicTags)
  tags.vm.$emit('update:value', ['首页'])
  await nextTick()
  await click('保存')
  return { before, persist, tags }
}

it('锁定区块内存在跳转时提示解锁，不进入确认或写入，保留蓝图草稿供修正', async () => {
  const { before, persist, tags } = await edit(true)
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('解锁')
  expect(document.body.textContent).not.toContain('删除并保存')
  expect(persist).not.toHaveBeenCalled()
  expect(studio.projects.value[0]).toEqual(before)
  expect(tags.props('value')).toEqual(['首页'])

  tags.vm.$emit('update:value', ['活动', '首页'])
  await nextTick()
  await click('保存')
  expect(persist).toHaveBeenCalledOnce()
  expect(persist.mock.calls[0][0].design?.pages).toEqual([...before.design!.pages].reverse())
})

it('允许删页时仅在确认后写入清理过链接的快照', async () => {
  const { before, persist } = await edit(false)
  expect(document.body.textContent).toContain('以下页面的内容及相关跳转链接将被移除：活动')
  expect(persist).not.toHaveBeenCalled()
  await click('删除并保存')
  expect(persist).toHaveBeenCalledOnce()
  const saved = persist.mock.calls[0][0]
  expect(saved.pages).toEqual(['首页'])
  expect(saved.design?.pages).toHaveLength(1)
  expect(saved.design?.pages[0].nodes[0].children[0]).not.toHaveProperty('href')
  expect(studio.projects.value[0]).toEqual(before)
})
