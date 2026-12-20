// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NModal, NSelect, NTree } from 'naive-ui'
import { nextTick } from 'vue'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import LayerPanel from './LayerPanel.vue'
import type { DesignNode, DesignPage } from './model'

// happy-dom 没有布局，按 widgets.test.ts 的约定给虚拟列表提供初始尺寸。
vi.hoisted(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class extends ResizeObserver {
      constructor(private notify: ResizeObserverCallback) {
        super(notify)
      }
      observe(target: Element) {
        const contentRect = new DOMRect(0, 0, 240, 320)
        this.notify([{ target, contentRect } as ResizeObserverEntry], this)
      }
    },
  )
})
afterAll(() => vi.unstubAllGlobals())
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const first: DesignNode = { id: 'a', kind: 'text', text: '标题', children: [], style: {} }
const section: DesignNode = { ...first, id: 'b', kind: 'section', text: '区块' }
const page: DesignPage = { id: 'home', name: '首页', nodes: [first, section, { ...first, id: 'c' }] }

async function render(model = page) {
  const view = mount(LayerPanel, {
    attachTo: document.body,
    global: { stubs: { transition: false } },
    props: { page: model, pages: [model], selectedId: null },
  })
  await flushPromises()
  return view
}

it('文字和样式更新复用树结构，移动、锁定后刷新层级和操作能力', async () => {
  const view = await render()
  const rows = () => view.getComponent(NTree).props('data')
  const before = rows()
  const renamed = { ...first, text: '新标题', style: { fontSize: 17 } }
  const changed = { ...page, nodes: [renamed, ...page.nodes.slice(1)] }
  await view.setProps({ page: changed, pages: [changed] })
  expect(rows()).toBe(before)
  const row = () => view.get('[data-layer-id="a"]')
  expect(row().text()).toContain('新标题')
  expect(row().get('.layer-move-button').attributes('aria-label')).toBe('移动到：新标题')
  const nested = { ...page, nodes: [{ ...section, locked: true, children: [renamed] }] }
  await view.setProps({ page: nested, pages: [nested] })
  await flushPromises()
  expect(rows()).not.toBe(before)
  expect(row().attributes('aria-level')).toBe('2')
  expect(row().attributes('aria-label')).toContain('祖先已锁定')
  expect(row().find('.layer-move-button').exists()).toBe(false)
})

async function drag(model = page) {
  const view = await render(model)
  const source = view.get('[data-layer-id="a"]')
  const target = view.get('[data-layer-id="b"]')
  vi.spyOn(target.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 200, 32))
  const dataTransfer = new DataTransfer()
  // happy-dom 尚未实现 NTree 设置拖动预览图所需的浏览器接口。
  dataTransfer.setDragImage = vi.fn()
  const event = { dataTransfer, clientY: 116 }
  await source.trigger('dragstart', event)
  return { view, source, target, event }
}

it('真实树行在 dragenter 即刷新提示，移至区块下沿只发一次同级后移，保留加选', async () => {
  const { view, source, target, event } = await drag()
  await target.trigger('dragenter', event)
  expect(target.classes()).toContain('layer-drop-inside')
  const bottom = { ...event, clientY: 129 }
  await target.trigger('dragover', bottom)
  expect(target.classes()).toContain('layer-drop-after')
  await target.trigger('drop', bottom)
  await target.trigger('drop', bottom)
  expect(view.emitted('pageCommand')).toEqual([[{ type: 'move', id: 'a', to: { parentId: null, index: 2 } }]])
  expect(view.emitted('select')).toBeUndefined()
  expect(source.classes()).not.toContain('layer-moving')
  await target.trigger('click', { shiftKey: true })
  await source.trigger('click')
  expect(view.emitted('select')).toEqual([
    ['b', true],
    ['a', false],
  ])
})

it('取消、外部数据和切页后的迟到 drop 不得移动图层', async () => {
  const { view, source, target, event } = await drag()
  await target.trigger('dragover', event)
  await source.trigger('keydown', { key: 'Escape' })
  expect(target.classes()).not.toContain('layer-drop-inside')
  await target.trigger('drop', event)
  await source.trigger('dragstart', event)
  await target.trigger('drop', { ...event, dataTransfer: new DataTransfer() })
  await source.trigger('dragstart', event)
  const other = { ...page, id: 'other' }
  await view.setProps({ page: other, pages: [other] })
  await view.get('[data-layer-id="b"]').trigger('drop', event)
  expect(view.emitted('pageCommand')).toBeUndefined()
})

it('边缘拖动时通过树实例滚动，虚拟源行缺失 dragend 时抬起指针也停止', async () => {
  const { view, target, event } = await drag()
  vi.useFakeTimers()
  const tree = view.getComponent(NTree)
  const scroll = vi.spyOn(tree.vm, 'scrollTo')
  vi.spyOn(view.get('.layer-tree-area').element, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 200, 128),
  )
  await target.trigger('dragover', event)
  vi.advanceTimersByTime(50)
  expect(scroll).toHaveBeenCalledWith({ top: 12 })
  window.dispatchEvent(new PointerEvent('pointerup'))
  vi.advanceTimersByTime(200)
  await nextTick()
  expect(scroll).toHaveBeenCalledTimes(1)
  expect(target.classes()).not.toContain('layer-drop-inside')
  expect(view.emitted('pageCommand')).toBeUndefined()
})

it('锁定行可选择但不能拖动，不能将中部落点降级成同级排序', async () => {
  const locked = { ...section, locked: true }
  const { view, source, target, event } = await drag({ ...page, nodes: [first, locked] })
  expect(target.find('.layer-move-button').exists()).toBe(false)
  expect(target.find('.layer-lock-icon').exists()).toBe(true)
  await target.trigger('dragover', event)
  expect(event.dataTransfer.dropEffect).toBe('none')
  await target.trigger('drop', event)
  await target.trigger('dragstart', event)
  await source.trigger('drop', event)
  expect(view.emitted('pageCommand')).toBeUndefined()
  await target.trigger('click')
  expect(view.emitted('select')).toEqual([['b', false]])
})

it('移动到使用带大纲编号的目标选项，禁用原位，不触发行选择或直接修改文档', async () => {
  const view = await render()
  const action = view.get('[aria-label="移动到：标题"]')
  await action.trigger('keydown', { key: 'Enter' })
  await action.trigger('click')
  await flushPromises()
  const select = view.findAllComponents(NSelect).find((item) => item.props('filterable'))!
  expect(select.props('options')).toEqual([
    { label: '2 区块', value: 'b' },
    { label: '3 标题', value: 'c' },
  ])
  select.vm.$emit('update:value', 'b')
  await nextTick()
  const radio = (value: string) =>
    document.querySelector<HTMLInputElement>('.layer-move-positions [value="' + value + '"]')!
  expect(radio('before').disabled).toBe(true)
  expect(radio('inside').checked).toBe(true)
  document.querySelector<HTMLButtonElement>('.layer-move-actions button:last-child')!.click()
  expect(view.emitted('select')).toBeUndefined()
  expect(view.emitted('pageCommand')).toEqual([[{ type: 'move', id: 'a', to: { parentId: 'b', index: 0 } }]])
  expect(section.children).toEqual([])
})

it('移动后按主线程回传的选择展开目标祖先，不展开其它手动收起的区块', async () => {
  const folder = { ...section, children: [{ ...first, id: 'child' }] }
  const other = { ...section, id: 'd', children: [{ ...first, id: 'other' }] }
  const view = await render({ ...page, nodes: [first, folder, other] })
  const tree = view.getComponent(NTree)
  tree.vm.$emit('update:expandedKeys', [])
  await nextTick()
  expect(tree.props('expandedKeys')).toEqual([])
  const next = { ...page, nodes: [{ ...folder, children: [...folder.children, first] }, other] }
  await view.setProps({ page: next, pages: [next], selectedId: first.id })
  await nextTick()
  expect(tree.props('expandedKeys')).toEqual(['b'])
})

it('切页丢弃移动草稿，不将原图层移动到新页面', async () => {
  const view = await render()
  await view.get('.layer-move-button').trigger('click')
  const dialog = () => view.findAllComponents(NModal).some((item) => item.props('show'))
  expect(dialog()).toBe(true)
  const next = { ...page, id: 'other' }
  await view.setProps({ page: next, pages: [next] })
  await nextTick()
  expect(dialog()).toBe(false)
  expect(view.emitted('pageCommand')).toBeUndefined()
})
