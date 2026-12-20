// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import CanvasSurface from './CanvasSurface.vue'
import type { DesignNode } from './model'

enableAutoUnmount(afterEach)

function title(id: string): DesignNode {
  return { id, kind: 'heading', text: id, style: {}, children: [] }
}

function canvas(nodes: DesignNode[]) {
  return mount(CanvasSurface, {
    attachTo: document.body,
    props: {
      page: { id: 'home', name: '首页', nodes },
      selectedId: 'a', preview: false, device: 'desktop', assets: {},
    },
  })
}

// 单看组件 updated 次数发现不了 v-for 遍历：检查列表中未改动节点的键有没有被读。
it('切换单选和多选不再扫描千层列表，改字和跨页仍更新正确节点', async () => {
  const nodes = [title('a'), title('b'), ...Array.from({ length: 998 }, (_, i) => title('n' + i))]
  const read = vi.fn(() => 'tail')
  Object.defineProperty(nodes[999], 'id', { get: read })
  const view = canvas(nodes)
  const original = view.get('[data-node-id="a"]').element
  expect(read).toHaveBeenCalled()
  read.mockClear()
  await view.setProps({ selectedId: 'b' })
  await view.setProps({ multiple: ['a', 'b'] })
  expect(view.get('.yk-canvas-selected').text()).toBe('b')
  expect(view.get('.yk-canvas-additional').text()).toBe('a')
  expect(read).not.toHaveBeenCalled()

  const changed = { ...view.props('page'), nodes: [nodes[0], { ...nodes[1], text: '新版' }, ...nodes.slice(2)] }
  await view.setProps({ page: changed })
  expect(view.get('.yk-canvas-selected').text()).toBe('新版')
  expect(view.get('[data-node-id="a"]').element).toBe(original)
  await view.setProps({ page: { ...changed, id: 'other', nodes: changed.nodes.slice(0, 2) } })
  expect(view.get('[data-node-id="a"]').element).not.toBe(original)
  await view.setProps({ selectedId: 'a', multiple: [] })
  expect(view.get('.yk-canvas-selected').text()).toBe('a')
})

it('容器内 F2 和取消不扫描兄弟层，父布局和锁定变化仍传到子层', async () => {
  const read = vi.fn(() => 'sibling')
  const sibling = { ...title('sibling'), get id() { return read() } }
  const section: DesignNode = { ...title('group'), kind: 'section', children: [title('a'), sibling] }
  const view = canvas([section])
  const layer = view.get('[data-node-id="a"]')
  read.mockClear()
  await layer.trigger('keydown', { key: 'F2' })
  const editor = view.get('.yk-canvas-input')
  const layoutText = vi.spyOn(editor.element as HTMLElement, 'innerText', 'get')
  await editor.trigger('keydown', { key: 'Escape' })
  expect(layoutText).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
  expect(layer.attributes('draggable')).toBe('true')
  const locked = { ...section, locked: true, style: { freeLayout: true } }
  await view.setProps({ page: { ...view.props('page'), nodes: [locked] } })
  expect(layer.attributes('data-locked')).toBe('true')
  expect((layer.element as HTMLElement).style.position).toBe('absolute')
})

it('嵌套列表改字、重排再恢复快照，复用未改节点并按新序号放置', async () => {
  const a = title('a')
  const b = title('b')
  const group: DesignNode = { ...title('group'), kind: 'section', children: [a, b], style: { freeLayout: true } }
  const view = canvas([group])
  const original = view.props('page')
  const first = view.get<HTMLElement>('[data-node-id="a"]').element
  const second = view.get<HTMLElement>('[data-node-id="b"]').element
  const initialTop = first.style.top
  const nextTop = second.style.top
  expect(nextTop).not.toBe(initialTop)
  const revised = { ...b, text: '改字' }
  const replace = (children: DesignNode[]) =>
    view.setProps({ page: { ...original, nodes: [{ ...group, children }] } })
  await replace([a, revised])
  expect(second.textContent).toBe('改字')
  await replace([revised, a])
  expect(first.style.top).toBe(nextTop)
  await view.setProps({ page: original })
  expect(first.style.top).toBe(initialTop)
  expect(second.textContent).toBe('b')
  expect(view.get('[data-node-id="a"]').element).toBe(first)
})
