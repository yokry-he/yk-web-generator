// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NSelect, NTree } from 'naive-ui'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import LayerPanel from './LayerPanel.vue'
import type { DesignNode, DesignPage } from './model'

vi.hoisted(() => {
  vi.stubGlobal('ResizeObserver', class extends ResizeObserver {
    constructor(private notify: ResizeObserverCallback) {
      super(notify)
    }
    observe(target: Element) {
      this.notify([{ target, contentRect: new DOMRect(0, 0, 240, 320) } as ResizeObserverEntry], this)
    }
  })
})
enableAutoUnmount(afterEach)
afterAll(() => vi.unstubAllGlobals())
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const leaf = (id: string): DesignNode => ({ id, kind: 'text', text: '同名', style: {}, children: [] })
const section = (id: string, children: DesignNode[]): DesignNode => ({
  id, kind: 'section', text: id, style: {}, children,
})
const inner = section('inner', [leaf('a'), leaf('b')])
const outer = section('outer', [inner, leaf('c')])
const other = section('other', [leaf('d')])
const page: DesignPage = { id: 'home', name: '首页', nodes: [outer, other] }

async function render(selectedId: string | null = null, multiple: string[] = []) {
  const view = mount(LayerPanel, {
    attachTo: document.body,
    props: { page, pages: [page], selectedId, multiple },
    global: { stubs: { transition: false } },
  })
  await flushPromises()
  const tree = () => view.getComponent(NTree)
  const row = (id: string) => view.get('[data-layer-id="' + id + '"]')
  const isolate = async (id: string) => {
    await row(id).get('.layer-isolate-button').trigger('click')
    await flushPromises()
  }
  const search = view.get<HTMLInputElement>('[aria-label="搜索图层"]')
  return { view, tree, row, isolate, search }
}

it('隔离和逐级返回还原搜索与展开快照，不抢选区，不让根层参与移动', async () => {
  const { view, tree, row, isolate, search } = await render('a', ['d', 'a'])
  tree().vm.$emit('update:expandedKeys', ['outer', 'inner'])
  await search.setValue('首页')
  await isolate('outer')
  expect(view.get('.isolation-outside').text()).toContain('1 层')
  expect(tree().props('selectedKeys')).toEqual(['d', 'a'])
  expect(view.find('[data-layer-id="other"]').exists()).toBe(false)
  expect(row('outer').find('.layer-move-button').exists()).toBe(false)
  await search.setValue('同名')
  expect(view.get('.layer-search-status').text()).toBe('1/3')
  await isolate('inner')
  expect(row('inner').attributes('aria-level')).toBe('1')
  expect(row('a').attributes('aria-level')).toBe('2')
  await search.setValue('同名')
  expect(view.get('.layer-search-status').text()).toBe('1/2')
  await search.trigger('keydown', { key: 'Escape' })
  expect(search.element.value).toBe('')
  await search.trigger('keydown', { key: 'Escape' })
  expect(search.element.value).toBe('同名')
  await view.get('[aria-label="退出隔离"]').trigger('click')
  expect(search.element.value).toBe('首页')
  expect(tree().props('expandedKeys')).toEqual(['outer', 'inner'])
  expect(view.emitted('select')).toBeUndefined()
  expect(view.emitted('pageCommand')).toBeUndefined()
})

it('深层编号、路径与显式定位均指向真实图层；外部改选恢复全页', async () => {
  const { view, isolate, search, tree } = await render()
  await isolate('outer')
  tree().vm.$emit('update:expandedKeys', [])
  await search.setValue('#1.1.2')
  await flushPromises()
  expect(view.get('.layer-search-status').text()).toBe('1 项')
  await view.get('[aria-label="定位图层：#1.1.2 / outer / inner / 同名"]').trigger('click')
  expect(view.emitted('select')).toEqual([['b', false, 'search']])
  await view.setProps({ selectedId: 'b' })
  expect(tree().props('expandedKeys')).toEqual(['outer', 'inner'])
  await view.setProps({ selectedId: 'd' })
  expect(view.find('.layer-isolation').exists()).toBe(false)
  expect(tree().props('selectedKeys')).toEqual(['d'])
  expect(view.emitted('select')).toHaveLength(1)
})

it('拖放和移动弹窗均拒绝分支外目标，允许分支内真实槽位', async () => {
  const { view, row, isolate } = await render()
  await isolate('inner')
  const move = async (target: string, y: number) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.setDragImage = vi.fn()
    const dest = row(target)
    vi.spyOn(dest.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 32))
    await row('a').trigger('dragstart', { dataTransfer })
    await dest.trigger('drop', { dataTransfer, clientY: y })
  }
  await move('inner', 1)
  expect(view.emitted('pageCommand')).toBeUndefined()
  await move('b', 30)
  expect(view.emitted('pageCommand')).toEqual([[{ type: 'move', id: 'a', to: { parentId: 'inner', index: 2 } }]])
  await row('a').get('.layer-move-button').trigger('click')
  await flushPromises()
  const target = view.findAllComponents(NSelect).find(item => item.props('filterable'))!
  expect(target.props('options')?.map(item => item.value)).toEqual(['inner', 'b'])
})

it('祖先加锁立即生效，删除隔离根或切页不会复用旧分支', async () => {
  const { view, row, isolate, search } = await render()
  await isolate('inner')
  await view.setProps({ page: { ...page, nodes: [{ ...outer, locked: true }, other] } })
  expect(row('inner').attributes('aria-label')).toContain('祖先已锁定')
  expect(row('a').find('.layer-move-button').exists()).toBe(false)
  await view.setProps({ page: { ...page, nodes: [other] } })
  expect(view.find('.layer-isolation').exists()).toBe(false)
  await flushPromises()
  await isolate('other')
  await search.setValue('同名')
  await view.setProps({ page: { ...page, id: 'next' } })
  expect(view.find('.layer-isolation').exists()).toBe(false)
  expect(view.get<HTMLInputElement>('[aria-label="搜索图层"]').element.value).toBe('')
})
