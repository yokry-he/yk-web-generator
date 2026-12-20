// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NDropdown, NMessageProvider, NTree } from 'naive-ui'
import { computed, h, nextTick, shallowRef } from 'vue'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import CanvasSurface from './CanvasSurface.vue'
import LayerActions from './LayerActions.vue'
import LayerPanel from './LayerPanel.vue'
import LayerSearch from './LayerSearch.vue'
import { indexLayers } from './layerMove'
import * as search from './layerSearch'
import type { DesignDoc, DesignNode } from './model'
import { useLayerDistance } from './useLayerDistance'
import { useSelection } from './useSelection'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())
afterAll(() => vi.unstubAllGlobals())

function title(id: string, text = id): DesignNode {
  return { id, text, kind: 'heading', style: {}, children: [] }
}

function startDrag(layer: Element) {
  const event = new DragEvent('dragstart', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: new DataTransfer() })
  return layer.dispatchEvent(event)
}

// 虚拟列表在导入时创建共享观察器，需提前为没有布局的 happy-dom 提供视口。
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

it('可见区内改选只刷新差集的操作按钮，最近边缘定位，随后改字不触发定位', async () => {
  const nodes = Array.from({ length: 600 }, (_, i) => title('n' + i))
  const page = { id: 'home', name: '首页', nodes }
  const updated = new Set<string>()
  const view = mount(LayerPanel, {
    attachTo: document.body,
    props: { page, pages: [page], selectedId: 'n1' },
    global: {
      mixins: [{
        updated() {
          const el = this.$el
          if (el instanceof HTMLElement && el.classList.contains('layer-move-button')) {
            updated.add(el.getAttribute('aria-label')!)
          }
        },
      }],
    },
  })
  await flushPromises()
  const buttons = view.findAll('.layer-move-button')
  expect(buttons.length).toBeGreaterThan(3)
  expect(buttons.length).toBeLessThan(100)
  const area = view.get('.layer-tree-area').element
  vi.spyOn(area, 'clientHeight', 'get').mockReturnValue(320)
  const scroll = vi.spyOn(view.getComponent(NTree).vm, 'scrollTo')
  updated.clear()
  await view.setProps({ selectedId: 'n2' })
  await nextTick()
  expect(view.get('[data-layer-id="n1"]').attributes('aria-selected')).toBe('false')
  expect(view.get('[data-layer-id="n2"]').attributes('aria-selected')).toBe('true')
  expect(updated).toEqual(new Set(['移动到：n1', '移动到：n2']))
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ key: 'n2', debounce: true })
  const changed = { ...page, nodes: nodes.map((node, i) => i === 2 ? title('n2', '改字') : node) }
  await view.setProps({ page: changed, pages: [changed] })
  await nextTick()
  expect(view.get('[data-layer-id="n2"]').text()).toBe('改字')
  expect(scroll).toHaveBeenCalledTimes(1)
})

it('千层搜索只解析变动节点，保留先序和当前命中位置，撤销不串用同 ID 文案', async () => {
  const build = vi.spyOn(search, 'layerSearchText')
  const nodes = Array.from({ length: 1000 }, (_, i) => title('n' + i, '标题 {{brand}}'))
  const layers = indexLayers(nodes)
  const view = mount(LayerSearch, {
    props: { layers, selectedId: 'n999', variables: [{ key: 'brand', value: '春季' }], disabled: false },
  })
  const input = view.get('input')
  const status = () => view.get('[role="status"]').text()
  expect(build).not.toHaveBeenCalled()
  await input.setValue('春季')
  expect(status()).toBe('1000/1000')
  await input.trigger('keydown', { key: 'Enter' })
  expect(view.emitted('select')).toEqual([['n0']])
  await view.setProps({ selectedId: 'n0' })
  await input.setValue('标题 春季')
  expect(build).toHaveBeenCalledTimes(1000)

  const changed = [title('n0', '秋季'), ...nodes.slice(1)]
  await view.setProps({ layers: indexLayers(changed) })
  expect(status()).toBe('999 项')
  expect(build).toHaveBeenCalledTimes(1001)
  await view.setProps({ layers: indexLayers([...changed].reverse()) })
  await input.trigger('keydown', { key: 'ArrowDown' })
  expect(view.emitted('select')?.at(-1)).toEqual(['n999'])
  await view.setProps({ layers })
  expect(status()).toBe('1/1000')
  expect(build).toHaveBeenCalledTimes(1001)
  await view.setProps({ variables: [{ key: 'brand', value: '夏季' }] })
  expect(status()).toBe('无匹配')
  expect(build).toHaveBeenCalledTimes(2001)
  await input.setValue('')
  await view.setProps({ layers: indexLayers([title('n0', '冬季')]) })
  expect(build).toHaveBeenCalledTimes(2001)
})

it('切换组件源版本、失联和恢复时只更新对应实例的检索文本', async () => {
  const build = vi.spyOn(search, 'layerSearchText')
  const layers = indexLayers(['a', 'b'].map((id) => ({
    ...title('copy-' + id, ''), kind: 'instance', sourceId: id,
  })))
  const a = { ...title('a', '海边'), reusable: true }
  const b = { ...title('b', '林间'), reusable: true }
  const sources = new Map([['a', a], ['b', b]])
  const view = mount(LayerSearch, { props: { layers, sources, selectedId: null, disabled: false } })
  await view.get('input').setValue('海边')
  const status = () => view.get('[role="status"]').text()
  expect(status()).toBe('1 项')
  await view.setProps({ sources: new Map(sources) })
  expect(build).toHaveBeenCalledTimes(2)
  await view.setProps({ sources: new Map(sources).set('a', { ...a, text: '山顶' }) })
  expect(status()).toBe('无匹配')
  expect(build).toHaveBeenCalledTimes(3)
  await view.setProps({ sources: new Map([['b', b]]) })
  expect(build).toHaveBeenCalledTimes(4)
  await view.setProps({ sources })
  expect(status()).toBe('1 项')
  expect(build).toHaveBeenCalledTimes(5)
})

it('选区跳转复用页面索引，改字后刷新槽位和父链，源和令牌各自按版本失效', () => {
  const child = title('child')
  const parent: DesignNode = { ...title('parent'), kind: 'section', children: [child] }
  const source = { ...title('source'), reusable: true }
  const nodes = [parent, title('second'), source]
  const page = { id: 'home', name: '首页', nodes }
  const doc = shallowRef<DesignDoc>({ schemaVersion: 2, pages: [page] })
  let selection!: ReturnType<typeof useSelection>
  const probe = {
    setup() {
      selection = useSelection(computed(() => doc.value.pages[0]), doc, shallowRef('desktop'), vi.fn())
      return () => null
    },
  }
  mount(NMessageProvider, { slots: { default: () => h(probe) } })
  const { layerIndex, position, selected, select, sources, parentLock } = selection
  const first = layerIndex.value
  const original = sources.value
  select('second')
  select('child', true)
  expect(selected.value.map((n) => n.id)).toEqual(['child', 'second'])
  expect(selection.mixed.value).toBe(true)
  select('parent', true)
  expect(selection.mixed.value).toBe(false)
  expect(selected.value.map((n) => n.id)).toEqual(['parent', 'second'])
  expect(layerIndex.value).toBe(first)
  select('child')
  expect(position.value).toBe(first.get('child'))
  const locked = { ...parent, locked: true, children: [title('first'), title('child', '新版')] }
  const replace = (item: DesignNode) => {
    doc.value = { ...doc.value, pages: [{ ...page, nodes: [locked, nodes[1], item] }] }
  }
  replace(source)
  expect(position.value?.index).toBe(1)
  expect(position.value?.node.text).toBe('新版')
  expect(parentLock.value).toBe(locked)
  expect(sources.value).toBe(original)
  replace({ ...source, text: '组件新版' })
  const revised = sources.value
  expect(revised.get('source')?.text).toBe('组件新版')
  doc.value = { ...doc.value, styleTokens: [{ id: 't', name: '色', kind: 'color', value: '#000000' }] }
  expect(sources.value).not.toBe(revised)
  expect(sources.value.tokens.get('t')?.value).toBe('#000000')
})

it('画布复用节点后仍响应多选、变量、重排和预览，保持未改节点的 DOM 身份', async () => {
  const nodes = [title('a', '{{brand}}'), title('b'), title('c')]
  const page = { id: 'p', name: '首页', nodes }
  const view = mount(CanvasSurface, {
    props: { page, assets: {}, device: 'desktop', selectedId: 'a', preview: false },
  })
  const a = view.get('[data-node-id="a"]')
  await view.setProps({ selectedId: 'c', multiple: ['c', 'a'], variables: [{ key: 'brand', value: '新版' }] })
  expect(a.classes()).toContain('yk-canvas-additional')
  expect(a.text()).toBe('新版')
  expect(view.get('[aria-current="true"]').text()).toBe('c')
  await view.setProps({ page: { ...page, nodes: [nodes[2], nodes[0], title('b', '改字')] } })
  expect(view.findAll('[data-node-id]').map((row) => row.text())).toEqual(['c', '新版', '改字'])
  expect(view.get('[data-node-id="a"]').element).toBe(a.element)
  await view.setProps({ preview: true })
  expect(view.find('[aria-current], .yk-canvas-additional').exists()).toBe(false)
  await view.setProps({ preview: false, multiple: [], selectedId: 'b' })
  expect(view.get('[aria-current="true"]').text()).toBe('改字')
})

it('行内编辑只更新目标和祖先，其他分支仍受画布级拖放保护', async () => {
  const group = (id: string, children: DesignNode[]): DesignNode => ({
    ...title(id), kind: 'section', children,
  })
  const nodes = [
    group('outer', [group('inner', [title('target'), title('sibling')])]),
    group('other', Array.from({ length: 96 }, (_, i) => title('n' + i))),
  ]
  const updated = new Set<string>()
  const view = mount(CanvasSurface, {
    attachTo: document.body,
    props: {
      page: { id: 'p', name: '首页', nodes }, assets: {}, device: 'desktop', selectedId: 'target', preview: false,
    },
    global: {
      mixins: [{
        updated() {
          const el = this.$el
          if (el instanceof HTMLElement && el.dataset.nodeId) updated.add(el.dataset.nodeId)
        },
      }],
    },
  })
  const target = view.get('[data-node-id="target"]')
  await target.trigger('keydown', { key: 'F2' })
  const path = new Set(['outer', 'inner', 'target'])
  expect(updated).toEqual(path)
  expect(view.findAll('[draggable="false"]').map((el) => el.attributes('data-node-id'))).toEqual([...path])
  const other = view.get('[data-node-id="n0"]').element
  expect(startDrag(other)).toBe(false)
  updated.clear()
  await view.get('.yk-canvas-input').trigger('keydown', { key: 'Escape' })
  expect(updated).toEqual(path)
  expect(view.find('[draggable="false"]').exists()).toBe(false)
  expect(view.emitted('command')).toBeUndefined()
  expect(startDrag(other)).toBe(true)
  await view.trigger('dragend')
  await target.trigger('dblclick')
  await view.setProps({ preview: true })
  await view.setProps({ preview: false })
  expect(view.find('.yk-canvas-input').exists()).toBe(false)
  expect(view.find('[draggable="false"]').exists()).toBe(false)
})

it('按下锁定子层不能启动祖先拖动，下一次直接拖容器不受影响', async () => {
  const nodes: DesignNode[] = [
    { ...title('outer'), kind: 'section', children: [{ ...title('child'), locked: true }] },
  ]
  const view = mount(CanvasSurface, {
    props: { page: { id: 'p', name: '首页', nodes }, assets: {}, device: 'desktop', selectedId: null, preview: false },
  })
  const parent = view.get('[data-node-id="outer"]')
  await view.get('[data-node-id="child"]').trigger('pointerdown')
  expect(startDrag(parent.element)).toBe(false)
  await parent.trigger('pointerdown')
  expect(startDrag(parent.element)).toBe(true)
})

it('改字复用菜单，首尾位置、锁和复用状态变化后不能保留旧操作', async () => {
  const props = {
    node: title('a'), count: 1, locked: false, canPaste: false, canPasteStyle: false, first: true, last: false,
  }
  const view = mount(LayerActions, { props })
  const options = () => view.getComponent(NDropdown).props('options')
  const before = options()
  await view.setProps({ node: title('a', '改字') })
  expect(options()).toBe(before)
  await view.setProps({ first: false, last: true, node: { ...title('a'), reusable: true } })
  expect(options()).toContainEqual(expect.objectContaining({ key: 'up', disabled: false }))
  expect(options()).toContainEqual(expect.objectContaining({ key: 'down', disabled: true }))
  expect(options()).toContainEqual(expect.objectContaining({ key: 'link', disabled: false }))
  await view.setProps({ locked: true, node: { ...title('a'), locked: true } })
  expect(options()).toContainEqual(expect.objectContaining({ key: 'lock', label: '解锁图层' }))
  expect(options()).not.toContainEqual(expect.objectContaining({ key: 'link' }))
})

it('同一悬停目标只测一次，选区换版或滚动后不保留旧距离', async () => {
  const current = shallowRef<DesignNode | undefined>(title('a'))
  const paper = document.createElement('div')
  const viewport = document.createElement('div')
  viewport.append(paper)
  const selected = document.createElement('div')
  selected.className = 'yk-canvas-node yk-canvas-selected'
  const target = document.createElement('div')
  target.className = 'yk-canvas-node'
  paper.append(selected, target)
  const rect = vi.spyOn(target, 'getBoundingClientRect')
  let comparison!: ReturnType<typeof useLayerDistance>
  mount({
    setup() {
      comparison = useLayerDistance(shallowRef(paper), shallowRef(100), () => current.value)
      return () => null
    },
  })
  await nextTick()
  const hover = () => target.dispatchEvent(new PointerEvent('pointermove', { altKey: true, bubbles: true }))
  hover()
  hover()
  expect(comparison.value).toBeDefined()
  expect(rect).toHaveBeenCalledOnce()
  current.value = title('b')
  await nextTick()
  expect(comparison.value).toBeUndefined()
  hover()
  expect(rect).toHaveBeenCalledTimes(2)
  viewport.dispatchEvent(new Event('scroll'))
  expect(comparison.value).toBeUndefined()
  current.value = undefined
  await nextTick()
  hover()
  expect(rect).toHaveBeenCalledTimes(2)
})
