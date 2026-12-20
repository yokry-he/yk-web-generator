// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import CanvasSurface from './CanvasSurface.vue'
import * as style from './canvasStyle'
import * as design from './designSystem'
import * as variables from './variables'
import type { DesignNode } from './model'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

const sources = (value = '#456789') => new design.DesignSources([
  { id: 'main', name: '主色', kind: 'color', value: '#123456' },
  { id: 'accent', name: '强调色', kind: 'color', value },
])
function title(id: string, tokenId = 'main'): DesignNode {
  return {
    id, kind: 'heading', text: '标题' + id, style: {}, children: [],
    tokenRefs: [{ field: 'color', tokenId }],
  }
}

function canvas(nodes: DesignNode[]) {
  const updated = new Set<string>()
  const page = { name: '首页', id: 'home', nodes }
  const view = mount(CanvasSurface, {
    props: { page, sources: sources(), assets: {}, device: 'desktop', selectedId: null, preview: false },
    global: {
      mixins: [{
        updated() {
          const el = this.$el
          if (el instanceof HTMLElement && el.dataset.nodeId) updated.add(el.dataset.nodeId)
        },
      }],
    },
  })
  return { view, page, updated }
}

it('千层均绑定令牌：改一个标题只投影该层，改一种颜色不更新其他绑定', async () => {
  const nodes = Array.from({ length: 1000 }, (_, i) => title('n' + i, i ? 'main' : 'accent'))
  const { view, updated, page } = canvas(nodes)
  const paint = vi.spyOn(style, 'nodeStyle')
  const project = vi.spyOn(design, 'projectStyles')
  const first = view.get<HTMLElement>('[data-node-id="n0"]').element
  const changed = { ...page, nodes: [{ ...nodes[0], text: '新版' }, ...nodes.slice(1)] }
  await view.setProps({ page: changed })
  expect(first.textContent).toBe('新版')
  expect.soft(paint.mock.calls.length).toBeLessThanOrEqual(1)
  expect.soft(updated.size).toBe(1)
  expect.soft(project.mock.calls.flatMap(([items]) => items).length).toBeLessThanOrEqual(1)
  paint.mockClear()
  updated.clear()
  await view.setProps({ sources: sources('#abcdef') })
  expect(first.style.color).toMatch(/#abcdef|rgb\(171, 205, 239\)/)
  expect.soft(paint.mock.calls.length).toBe(1)
  expect.soft(updated.size).toBe(1)
  expect(nodes[0].style.color).toBeUndefined()
})

it('嵌套容器与文字独立响应令牌、断点覆盖、解除绑定和快照恢复', async () => {
  const a = { ...title('a', 'accent'), mobile: { color: '#112233' } }
  const box: DesignNode = { ...title('group'), kind: 'section', children: [a, title('b')] }
  const { view, updated, page } = canvas([box])
  const first = view.get<HTMLElement>('[data-node-id="a"]').element
  expect(first.style.color).toMatch(/#456789|rgb\(69, 103, 137\)/)
  await view.setProps({ device: 'mobile' })
  expect(first.style.color).toMatch(/#112233|rgb\(17, 34, 51\)/)
  updated.clear()
  await view.setProps({ sources: sources('#abcdef') })
  expect(updated.size).toBe(0)
  await view.setProps({ device: 'desktop' })
  expect(first.style.color).toMatch(/#abcdef|rgb\(171, 205, 239\)/)
  const plain = { ...a, tokenRefs: [], style: { color: '#444444' } }
  await view.setProps({ page: { ...page, nodes: [{ ...box, children: [plain, box.children[1]] }] } })
  expect(first.style.color).toMatch(/#444444|rgb\(68, 68, 68\)/)
  await view.setProps({ page, sources: sources() })
  expect(first.style.color).toMatch(/#456789|rgb\(69, 103, 137\)/)
  expect(first.parentElement?.style.color).toMatch(/#123456|rgb\(18, 52, 86\)/)
})

it('变量换版只解析有绑定的文本，纯文本和纯文本分段不订阅变量表', async () => {
  const bound = { ...title('a'), text: '{{brand}}' }
  const rich = { ...title('b'), textRuns: [{ start: 0, end: 1, style: { weight: 700 as const } }] }
  const { view, updated } = canvas([bound, rich, title('c')])
  const resolve = vi.spyOn(variables, 'resolveText')
  await view.setProps({ variables: [{ key: 'brand', value: '新版' }] })
  expect(view.get('[data-node-id="a"]').text()).toBe('新版')
  expect(resolve).toHaveBeenCalledTimes(1)
  expect(updated).toEqual(new Set(['a']))
})
