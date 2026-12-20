// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NTree } from 'naive-ui'
import { nextTick } from 'vue'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import LayerPanel from './LayerPanel.vue'
import * as search from './layerSearch'
import type { DesignNode, DesignPage } from './model'

// 与移动面板测试一致，为没有布局的 happy-dom 提供虚拟列表视口。
vi.hoisted(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class extends ResizeObserver {
      constructor(private notify: ResizeObserverCallback) {
        super(notify)
      }
      observe(target: Element) {
        this.notify([{ target, contentRect: new DOMRect(0, 0, 224, 320) } as ResizeObserverEntry], this)
      }
    },
  )
})
enableAutoUnmount(afterEach)
afterAll(() => vi.unstubAllGlobals())
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const leaf: DesignNode = {
  id: 'a',
  kind: 'heading',
  name: 'Hero 主标题',
  text: '欢迎 {{brand}}',
  children: [],
  style: {},
}
const branch: DesignNode = { id: 'b', kind: 'section', text: '首屏', children: [leaf], style: {} }
const last: DesignNode = { ...leaf, id: 'c', name: '页尾', text: 'hERO 区域' }
const other: DesignNode = { ...branch, id: 'd', children: [{ ...leaf, id: 'e', name: '副标题', text: '活动' }] }
const home: DesignPage = { id: 'home', name: '首页', nodes: [branch, other, last] }
const about: DesignPage = { id: 'about', name: '介绍', nodes: [{ ...leaf, id: 'f', name: '关于我们' }] }

async function render(page = home, selectedId: string | null = null, multiple: string[] = []) {
  const view = mount(LayerPanel, {
    attachTo: document.body,
    props: { page, pages: [page, about], selectedId, multiple, variables: [{ key: 'brand', value: '溪谷' }] },
  })
  await flushPromises()
  const input = () => view.get<HTMLInputElement>('input[aria-label="搜索图层"]')
  const status = () => view.get('.layer-search [role="status"]').text()
  const tree = view.getComponent(NTree)
  const scroll = vi.spyOn(tree.vm, 'scrollTo')
  return { view, tree, input, status, scroll }
}

it('输入只查当前页，名称、实际文案、类型均可查；无结果和清空不改变多选、树结构或滚动', async () => {
  const { view, input, status, tree, scroll } = await render(home, 'c', ['c', 'd'])
  const data = tree.props('data')
  for (const [term, result] of [
    ['  heRO ', '2/2'],
    ['欢迎 溪谷', '1 项'],
    ['{{brand}}', '1 项'],
    ['标题', '3/3'],
    ['HeAdInG', '3/3'],
    ['区块', '2 项'],
    ['   ', ''],
  ]) {
    await input().setValue(term)
    expect(status()).toBe(result)
  }
  await input().setValue('关于我们')
  expect(status()).toBe('无匹配')
  expect(view.get<HTMLButtonElement>('[aria-label="下一个匹配图层"]').element.disabled).toBe(true)
  await input().trigger('keydown', { key: 'Enter' })
  await input().trigger('keydown', { key: 'Escape' })
  expect(input().element.value).toBe('')
  expect(status()).toBe('')
  expect(tree.props('data')).toBe(data)
  expect(tree.props('selectedKeys')).toEqual(['c', 'd'])
  expect(scroll).not.toHaveBeenCalled()
  expect(view.emitted('select')).toBeUndefined()
  expect(view.emitted('pageCommand')).toBeUndefined()
})

it('组件子项、表单和实例覆盖文案定位到实际图层，不重复计数或选到跨页源节点', async () => {
  const widget: DesignNode = {
    ...last,
    id: 'tabs',
    kind: 'widget',
    widget: { kind: 'tabs', items: [{ label: '入场时间', value: '十点入场' }] },
  }
  const form: DesignNode = {
    ...last,
    id: 'form',
    kind: 'form',
    form: {
      fields: [{ id: 'tel', label: '电话', kind: 'text', required: true }],
      submit: '登记',
      success: '已登记',
    },
  }
  const instance: DesignNode = {
    id: 'copy',
    kind: 'instance',
    sourceId: branch.id,
    text: '',
    textOverrides: [{ id: leaf.id, text: '{{brand}}限定' }],
    children: [],
    style: {},
  }
  const { view, input, status } = await render({ ...home, nodes: [widget, form, instance] })
  await view.setProps({ sources: new Map([[branch.id, { ...branch, reusable: true }]]) })
  for (const [term, id] of [
    ['选项卡', 'tabs'],
    ['tAbs', 'tabs'],
    ['入场', 'tabs'],
    ['电话', 'form'],
    ['登记', 'form'],
    ['溪谷限定', 'copy'],
  ]) {
    await input().setValue(term)
    expect(status()).toBe('1 项')
    await input().trigger('keydown', { key: 'Enter' })
    expect(view.emitted('select')?.at(-1)).toEqual([id, false, 'search'])
  }
  await input().setValue('欢迎')
  expect(status()).toBe('无匹配')
})

it('按文档顺序循环，回传选中后只展开命中祖先，同一命中可重新定位', async () => {
  const { view, input, status, tree, scroll } = await render()
  const outside = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  const collapse = async () => {
    tree.vm.$emit('update:expandedKeys', [])
    await nextTick()
  }
  await collapse()
  await input().setValue('hero')
  expect(tree.props('expandedKeys')).toEqual([])
  const navigate = async (key: string, id: string, shiftKey = false) => {
    await input().trigger('keydown', { key, shiftKey })
    expect(view.emitted('select')?.at(-1)).toEqual([id, false, 'search'])
    await view.setProps({ selectedId: id })
    await nextTick()
    expect(scroll).toHaveBeenLastCalledWith({ key: id })
  }
  await navigate('Enter', 'a')
  expect(tree.props('expandedKeys')).toEqual(['b'])
  expect(status()).toBe('1/2')
  await navigate('ArrowDown', 'c')
  expect(status()).toBe('2/2')
  await navigate('Enter', 'a')
  await navigate('Enter', 'c', true)
  await navigate('ArrowUp', 'a')
  await collapse()
  scroll.mockClear()
  await input().setValue('主标题')
  await input().trigger('keydown', { key: 'Enter' })
  await nextTick()
  expect(view.emitted('select')).toHaveLength(6)
  expect(view.emitted('select')?.at(-1)).toEqual(['a', false, 'search'])
  expect(tree.props('expandedKeys')).toEqual(['b'])
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ key: 'a' })
  expect(outside).not.toHaveBeenCalled()
})

it('命中当前多选主项时仍通知画布退出多选并重新定位，按钮可反复使用', async () => {
  const { view, input, scroll } = await render(home, 'c', ['c', 'd'])
  await input().setValue('页尾')
  await view.get('[aria-label="上一个匹配图层"]').trigger('click')
  await view.setProps({ multiple: [] })
  await view.get('[aria-label="下一个匹配图层"]').trigger('click')
  await nextTick()
  expect(view.emitted('select')).toEqual([
    ['c', false, 'search'],
    ['c', false, 'search'],
  ])
  expect(scroll.mock.calls).toEqual([[{ key: 'c' }], [{ key: 'c' }]])
})

it('组合输入保留候选键，确认输入后才响应搜索；有词时 Escape 不向抽屉冒泡', async () => {
  const { view, input } = await render()
  const escape = vi.fn()
  view.get('.layer-panel').element.addEventListener('keydown', escape)
  await input().trigger('compositionstart')
  await input().trigger('keydown', { key: 'Escape' })
  expect(escape).not.toHaveBeenCalled()
  await input().trigger('compositionend')
  await input().setValue('标题')
  await input().trigger('compositionstart')
  await input().trigger('keydown', { key: 'Enter' })
  await input().trigger('keydown', { key: 'Escape' })
  expect(input().element.value).toBe('标题')
  await input().trigger('compositionend')
  await input().trigger('keydown', { key: 'ArrowDown', isComposing: true })
  await input().trigger('keydown', { key: 'Enter', keyCode: 229 })
  expect(view.emitted('select')).toBeUndefined()
  await input().trigger('keydown', { key: 'ArrowUp' })
  expect(view.emitted('select')).toEqual([['c', false, 'search']])
  await input().trigger('keydown', { key: 'Escape' })
  expect(escape).not.toHaveBeenCalled()
  await input().trigger('keydown', { key: 'Escape' })
  expect(escape).toHaveBeenCalledTimes(1)
})

it('搜索时非命中行仍可加选、拖放，位置使用完整文档的槽位', async () => {
  const { view, input } = await render()
  await input().setValue('hero')
  const target = view.get('[data-layer-id="d"]')
  await target.trigger('click', { shiftKey: true })
  expect(view.emitted('select')).toEqual([['d', true]])
  vi.spyOn(target.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 200, 32))
  const dataTransfer = new DataTransfer()
  dataTransfer.setDragImage = vi.fn()
  await view.get('[data-layer-id="c"]').trigger('dragstart', { dataTransfer })
  expect(input().element.disabled).toBe(true)
  await target.trigger('drop', { dataTransfer, clientY: 101 })
  expect(input().element.disabled).toBe(false)
  expect(input().element.value).toBe('hero')
  expect(view.emitted('pageCommand')).toEqual([[{ type: 'move', id: 'c', to: { parentId: null, index: 1 } }]])
})

it('大树保留虚拟化，结果随文案、变量和页面变化，不在更新时抢选或滚动', async () => {
  const build = vi.spyOn(search, 'layerSearchText')
  const nodes = Array.from({ length: 1000 }, (_, i) => ({ ...leaf, id: 'item-' + i }))
  const page = { ...home, nodes }
  const { view, input, status, scroll, tree } = await render(page)
  const data = tree.props('data')
  expect(build).not.toHaveBeenCalled()
  await input().setValue('溪')
  await input().setValue('溪谷')
  expect(build).toHaveBeenCalledTimes(1000)
  expect(status()).toBe('1000 项')
  expect(view.findAll('[data-layer-id]').length).toBeLessThan(100)
  await view.setProps({ variables: [{ key: 'brand', value: '山林' }] })
  expect(status()).toContain('无匹配')
  const changed = { ...page, nodes: [...nodes.slice(0, -1), { ...nodes[999], text: '溪谷' }] }
  await view.setProps({ page: changed })
  expect(tree.props('data')).toBe(data)
  expect(status()).toBe('1 项')
  expect(scroll).not.toHaveBeenCalled()
  expect(view.emitted('select')).toBeUndefined()
  await view.get('[aria-label="下一个匹配图层"]').trigger('click')
  expect(view.emitted('select')).toEqual([['item-999', false, 'search']])
  await view.setProps({ page: about })
  expect(input().element.value).toBe('')
  await input().trigger('keydown', { key: 'Enter' })
  expect(view.emitted('select')).toHaveLength(1)
})
