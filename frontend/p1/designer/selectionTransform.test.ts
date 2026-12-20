import { describe, expect, it } from 'vitest'
import type { DesignNode } from './model'
import { selectionTransform } from './selectionTransform'
import { selectionSpacing } from './selectionSpacing'
import type { TransformFrame } from './transform'

const rect = (left: number, top = 40, width = 40, height = 20) => ({ left, top, width, height })
const frame: TransformFrame = {
  box: rect(40, 40, 120, 60), parent: rect(0, 0, 400, 500), widthBase: 400, free: true,
}
function fixture() {
  const cells = [40, 120].map((left, index) => ({
    id: String(index), index, rect: rect(left / 2, 20 + index * 20, 20, 10) as DOMRect,
  }))
  const nodes: DesignNode[] = cells.map(({ id, index }) => ({
    id, kind: 'text', text: id, children: [], style: { freeX: index * 80 + 40, freeY: index * 40 + 40, width: 10, minHeight: 20 },
  }))
  return [nodes, cells, 'mobile', new Map()] as const
}

describe('多选变换', () => {
  it('50% 画布按同一锚点缩放位置和尺寸，等比操作只写一次当前断点', () => {
    const args = fixture()
    args[0][1].style.widthMode = 'fill'
    args[0][1].style.heightMode = 'fixed'
    args[0][1].mobile = { opacity: 60 }
    const project = selectionTransform(...args, frame, 0.5, 'resize')!
    expect(project(0, 0, { proportional: true, tolerance: 6 }).command()).toBeUndefined()
    const result = project(60, 5, { proportional: true })
    expect(result.box).toEqual(rect(40, 40, 180, 90))
    expect(result.command()).toEqual({ type: 'batch', commands: [
      { type: 'patch', id: '0', patch: { mobile: { width: 15, minHeight: 30 } } },
      { type: 'patch', id: '1', patch: { mobile: {
        opacity: 60, widthMode: 'fixed', widthPx: 60, heightPx: 30, freeX: 160, freeY: 100,
      } } },
    ] })
    expect(args[0][0].mobile).toBeUndefined()
  })
  it('反向拖动保持对角，按组内最严格上限约束，绝对定位写百分比', () => {
    const args = fixture()
    args[0].forEach((n, i) => { n.style = { position: 'absolute', x: 10 + i * 20, y: 40 + i * 40, maxWidth: 50 } })
    const project = selectionTransform(...args, { ...frame, free: false }, 0.5, 'top-left')!
    const result = project(-100, -100, { proportional: true })
    expect(result.box).toEqual(rect(10, 25, 150, 75))
    expect(result.command()).toMatchObject({ commands: [
      { patch: { mobile: { width: 12.5, x: 2.5, y: 25 } } }, { patch: { mobile: { x: 27.5, y: 75 } } },
    ] })
    expect(project(500, 0).box.width).toBeCloseTo(12)
    args[0][1].locked = true
    expect(selectionTransform(...args, frame, 0.5, 'width')).toBeUndefined()
  })
  it('拖动取两侧等距，关闭吸附时不产生提示，缩放保留最终参考线', () => {
    const peers = [rect(0), rect(240)]
    const move = selectionTransform(...fixture(), { ...frame, siblings: peers }, 0.5, 'move')!
    expect(move(36, 0).box.left).toBe(76)
    expect(move(36, 0).gaps).toEqual([])
    const result = move(36, 0, { tolerance: 6 })
    expect(result.box.left).toBe(80)
    expect(result.gaps.map(g => g.end - g.start)).toEqual([40, 40])
    const resize = selectionTransform(...fixture(), { ...frame, guides: [{ id: 1, axis: 'x', at: 180 }] }, 0.5, 'width')!
    expect(resize(16, 0, { tolerance: 6 }).lines).toMatchObject([{ axis: 'x', at: 180 }])
  })
  it('纵向延续已有间隔，忽略其他列和不相交的参照', () => {
    const peers = [rect(0, 0), rect(0, 40), rect(200, 70)]
    expect(selectionSpacing(rect(0, 84), peers, 'y').delta).toBe(-4)
    expect(selectionSpacing(rect(0, 80), peers, 'y').gaps).toHaveLength(2)
  })
  it('旋转层使用布局尺寸做等比缩放，不将外接框宽高写回，也不修改角度', () => {
    const [nodes, cells, device, sources] = fixture()
    nodes[0].style.rotation = 90
    const measured = [{ ...cells[0], layoutSize: { width: 20, height: 40 } }, cells[1]]
    const project = selectionTransform(nodes, measured, device, sources, frame, 0.5, 'width')!
    const result = project(60, 0)
    expect(result.box.height).toBe(90)
    expect(result.command()).toMatchObject({ commands: [
      { patch: { mobile: { width: 7.5, minHeight: 60 } } },
      { patch: { mobile: { width: 15, minHeight: 30 } } },
    ] })
    expect(nodes[0].style.rotation).toBe(90)
  })
})
