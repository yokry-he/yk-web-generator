// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import Site from '../visitor/Site.vue'
import CanvasSurface from './CanvasSurface.vue'
import InstancePanel from './InstancePanel.vue'
import ReusablePanel from './ReusablePanel.vue'
import { applyCommand, makeNode, validateDesign } from './engine'
import { makeInstance, sourcesFor } from './instances'
import type { Command, DesignDoc, DesignNode } from './model'
import { systemEditorKey } from './systemEditor'

enableAutoUnmount(afterEach)

function fixture() {
  const heading: DesignNode = {
    ...makeNode('heading'), text: '默认标题', reusable: true,
    componentProps: [{ id: 't', name: '标题', kind: 'text', targetId: 'title' }],
    id: 'title', tokenRefs: [{ field: 'color', tokenId: 'brand' }],
  }
  const detail = { ...makeNode('section'), hidden: true }
  const inner = { ...makeInstance(heading), propValues: [{ id: 't', value: '{{topic}}' }] }
  const parent: DesignNode = {
    ...makeNode('section'), reusable: true, allowNested: true, children: [inner, detail],
    componentProps: [{ id: 'show', name: '详情', kind: 'visible', targetId: detail.id }],
  }
  const item = { ...makeInstance(parent), propValues: [{ id: 'show', value: true }] }
  const page = { id: 'home', name: '首页', nodes: [item, makeInstance(parent)] }
  const doc: DesignDoc = {
    schemaVersion: 2,
    variables: [{ key: 'topic', value: '跨页标题' }],
    styleTokens: [{ id: 'brand', name: '品牌', kind: 'color', value: '#123456' }],
    pages: [page, { id: 'library', name: '组件', nodes: [heading, parent] }],
  }
  validateDesign(doc)
  return { doc, heading, inner, item, parent, page }
}
const canvas = { assets: {}, preview: true, device: 'desktop' as const, selectedId: null }
const provide = (execute: (command: Command) => boolean) => ({
  [systemEditorKey]: { execute, selected: ref([]), locked: ref(false) },
})

it('独立工程访客入口直接读取项目快照，按实例分别解析嵌套标题、颜色和显隐', () => {
  const { doc } = fixture()
  const view = mount(Site, {
    attachTo: document.body,
    props: { site: { name: '样例', design: doc, builtins: [] } },
  })
  const headings = view.findAll<HTMLElement>('.yk-canvas-heading')
  expect(headings.map((node) => node.text())).toEqual(['跨页标题', '跨页标题'])
  expect(headings[0].element.style.color).toMatch(/#123456|rgb\(18, 52, 86\)/)
  expect(view.findAll('.yk-canvas-section > .yk-canvas-section').map((node) => node.isVisible())).toEqual([true, false])
})

it('仅变更全局令牌也能刷新内层缓存；非法图在挂载实例前终止', async () => {
  const { doc, page, parent } = fixture()
  const view = mount(CanvasSurface, { props: { ...canvas, page, sources: sourcesFor(doc) } })
  const next = applyCommand(doc, page.id, {
    type: 'styleTokens', styleTokens: [{ id: 'brand', name: '品牌', kind: 'color', value: '#abcdef' }],
  })
  await view.setProps({ sources: sourcesFor(next) })
  expect(view.get<HTMLElement>('.yk-canvas-heading').element.style.color).toMatch(/#abcdef|rgb\(171, 205, 239\)/)
  await view.setProps({ sources: new Map([[parent.id, parent]]) })
  expect(view.findAll('.yk-canvas-missing')).toHaveLength(2)
  expect(view.find('.yk-canvas-section').exists()).toBe(true)
  expect(() => validateDesign({ ...doc, pages: [page] })).toThrow(/源图层/)
  const cyclic = { ...parent, children: [makeInstance(parent)] }
  await view.setProps({ sources: new Map([[parent.id, cyclic]]) })
  expect(view.get('[role="alert"]').text()).toMatch(/循环/)
  expect(view.find('.yk-instance-scope').exists()).toBe(false)
})

it('属性栏从旧覆盖无损切换到命名属性，显隐重置恢复来源，锁定阻止编辑', async () => {
  const { doc, inner, item } = fixture()
  const execute = vi.fn(() => true)
  const old = { ...inner, propValues: [], customText: '旧标题' }
  const view = mount(InstancePanel, {
    props: { doc, node: old, locked: false }, global: { provide: provide(execute) },
  })
  const value = view.get<HTMLTextAreaElement>('[aria-label="属性：标题"]')
  expect(value.element.value).toBe('旧标题')
  expect(view.find('[aria-label="实例根文案"]').exists()).toBe(false)
  await value.setValue('新标题')
  expect(execute).toHaveBeenCalledWith({
    type: 'patch', id: inner.id, patch: { customText: '', propValues: [{ id: 't', value: '新标题' }] },
  }, inner.id + ':prop:t')
  await view.setProps({ node: item })
  await view.get('[aria-label="重置属性：详情"]').trigger('click')
  expect(execute).toHaveBeenLastCalledWith({ type: 'patch', id: item.id, patch: { propValues: [] } }, undefined)
  await view.setProps({ locked: true })
  expect(view.get<HTMLButtonElement>('[aria-label="重置属性：详情"]').element.disabled).toBe(true)
})

it('组件库显式嵌入是单个事务；源自身禁用嵌入，源属性有实例引用时不能删除', async () => {
  const { parent, doc } = fixture()
  const execute = vi.fn((command: Command) => {
    const next = applyCommand(doc, 'library', command)
    expect(next.pages[1].nodes[1].children.at(-1)?.sourceId).toBe('title')
    return true
  })
  const global = { provide: provide(execute) }
  const props = { doc, node: parent, locked: false }
  const view = mount(InstancePanel, { props, global })
  expect(view.get<HTMLButtonElement>('[aria-label="删除属性：详情"]').element.disabled).toBe(true)
  const drawer = mount(ReusablePanel, {
    props: { ...props, assets: {} },
    global: { ...global, stubs: { teleport: true } },
  })
  await nextTick()
  const button = () => drawer.get<HTMLButtonElement>('.reuse-nest')
  expect(button().element.disabled).toBe(true)
  drawer.getComponent({ name: 'Select' }).vm.$emit('update:value', 'title')
  await nextTick()
  await button().trigger('click')
  expect(execute).toHaveBeenCalledOnce()
  expect(execute.mock.calls[0][0].type).toBe('batch')
})
