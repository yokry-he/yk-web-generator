import { describe, it, expect, vi } from 'vitest'
import { computed, shallowRef } from 'vue'
import { intersecting, translation } from './selectionDrag'
import { useSelection } from './useSelection'
import type { DesignNode, DesignDoc } from './model'
vi.mock('naive-ui', () => ({ useMessage: () => ({ info: vi.fn() }) }))
const make = (id: string, children: DesignNode[] = []): DesignNode => ({
  id,
  kind: children.length ? 'section' : 'text',
  text: id,
  children,
  style: {},
})
const cells = ['a', 'b'].map((id, index) => ({
  id,
  index,
  rect: { left: 20, top: index * 64, bottom: index * 64 + 20, right: 60 } as DOMRect,
}))
describe('画布组合选择', () => {
  it('只取相交图层，整组坐标触边时保持距离，不污染其他端', () => {
    expect(intersecting(cells, 12, 12, 22, 64)).toEqual([cells[0]])
    const nodes = [make('a'), make('b')]
    const shift = translation(nodes, cells, 'mobile', new Map(), true, 320)!
    expect(shift(-8, 20).command()).toEqual({
      type: 'batch',
      commands: [
        { type: 'patch', id: 'a', patch: { mobile: { freeY: 20 } } },
        { type: 'patch', id: 'b', patch: { mobile: { freeY: 84 } } },
      ],
    })
    expect(shift(500, 90).dx).toBe(288)
    expect(shift(-1, 0).command()).toBeUndefined()
    expect(translation(nodes, cells, 'desktop', new Map(), false, 320)).toBeUndefined()
    expect(translation(nodes, cells.slice(0, 1), 'desktop', new Map(), true, 320)).toBeUndefined()
    expect(nodes.every((node) => node.mobile === undefined)).toBe(true)
  })
  it('百分比坐标基于父级，整组触边不再移动', () => {
    const nodes = [make('a'), make('b')]
    nodes[0].style = { position: 'absolute', x: 50 }
    nodes[1].style = { position: 'absolute', x: 90 }
    const shift = translation(nodes, cells, 'tablet', new Map(), false, 400)!
    expect(shift(120, 0).command()).toEqual({
      type: 'batch',
      commands: [
        { type: 'patch', id: 'a', patch: { tablet: { x: 60 } } },
        { type: 'patch', id: 'b', patch: { tablet: { x: 100 } } },
      ],
    })
  })
  it('跨容器选择按文档顺序；避免组合、父子重复和锁定项局部修改', () => {
    const page = {
      id: 'p',
      name: '工作',
      nodes: [
        make('p1', [make('a'), make('b')]),
        make('p2', [make('c')]),
        { ...make('p3', [make('d')]), locked: true },
      ],
    }
    const doc = shallowRef<DesignDoc>({ schemaVersion: 2, pages: [page] })
    const execute = vi.fn(() => true)
    const s = useSelection(
      computed(() => page),
      doc,
      computed(() => 'desktop' as const),
      execute,
    )
    s.selectMany(['c', 'b', 'a'])
    expect(s.selected.value.map((n) => n.id)).toEqual(['a', 'b', 'c'])
    expect(s.mixed.value).toBe(true)
    s.operate('group')
    expect(execute).not.toHaveBeenCalled()
    s.select('p1', true)
    expect(s.multiple.value).toEqual(['c', 'p1'])
    s.select('b', true)
    expect(s.multiple.value).toEqual(['c', 'b'])
    s.selectMany(['d', 'b'])
    expect(s.locked.value).toBe(true)
    s.operate('remove')
    expect(execute).not.toHaveBeenCalled()
  })
})
