// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { measureTransform, transform } from './transform'

const parent = { left: 30, top: 40, width: 400, height: 300 }
const box = { left: 70, top: 60, width: 100, height: 60 }
const sibling = { left: 194, top: 151, width: 40, height: 40 }
const frame = { parent, box, widthBase: 400, siblings: [sibling] }

describe('同级参考线', () => {
  it('共线候选优先连接外框净距最近的参照，不被远处小图层抢占', () => {
    const tall = { ...sibling, top: 125, height: 200 }
    const far = { ...sibling, top: 150, height: 10 }
    expect(transform({ ...frame, siblings: [far, tall] }, 'move', 122, 0, 6).spanX?.gap).toBe(5)
  })

  it.each([
    [22, 28, 94, 91, 194, 151], // 右、下贴相邻的左、上
    [127, 94, 194, 151, 194, 151], // 左、上
    [62, 74, 134, 131, 234, 191], // 右、下
    [96, 83, 164, 141, 214, 171], // 中心
    [165, 134, 234, 191, 234, 191], // 左、上贴相邻的右、下
  ])('移动 (%i, %i) 用两轴各自的最近点', (dx, dy, left, top, guideX, guideY) => {
    expect(transform(frame, 'move', dx, dy, 6)).toMatchObject({
      box: { ...box, left, top },
      changes: { x: (left - parent.left) / 4, y: top - parent.top },
      guideX,
      guideY,
    })
  })

  it('只吸附被拖动的末端，用最终框计算参考线跨度与净距', () => {
    expect(transform(frame, 'width', 41, 33, 6)).toMatchObject({
      box: { ...box, width: 144 },
      changes: { width: 36 },
      guideX: 214,
      spanX: { start: 60, length: 131, gap: 31 },
      guideY: undefined,
    })
    expect(transform(frame, 'height', 19, 54, 6)).toMatchObject({
      changes: { minHeight: 111 },
      guideY: 171,
      spanY: { start: 70, length: 164, gap: 24 },
      guideX: undefined,
    })
    expect(transform(frame, 'resize', 63, 28, 6)).toMatchObject({
      changes: { width: 41, minHeight: 91 },
      guideX: 234,
      guideY: 151,
      spanX: { start: 60, length: 131, gap: 0 },
    })
  })

  it('与父级竞争时按距离选择，平局保留父级，不移动的轴不写入', () => {
    expect(transform(frame, 'width', 63, 0, 6).guideX).toBe(234)
    expect(transform(frame, 'width', 62, 0, 6).guideX).toBe(230)
    expect(transform(frame, 'move', 0, 29, 6).changes).toEqual({ y: 51 })
    expect(transform(frame, 'move', 0, 0, 6).changes).toEqual({})
    expect(transform(frame, 'move', 24, 31, 0)).toMatchObject({ guideX: undefined, guideY: undefined })
    expect(transform(frame, 'resize', 60, 220, 0)).toMatchObject({ guideX: undefined, guideY: undefined })
  })

  it('同一参考线上选择更近的图层，距离相对最终位置而非拖拽起点', () => {
    const near = { ...sibling, top: 270.25 }
    const result = transform({ ...frame, siblings: [sibling, near] }, 'move', 120, 186, 6)
    expect(result.guideY).toBe(310.25)
    expect(result.spanX).toEqual({ start: 250.25, length: 60, gap: 0 })
    expect(frame.box).toEqual(box)
  })

  it('越界目标不能覆盖合法值或产生伪参考线', () => {
    const outside = { ...frame, siblings: [{ left: 28, top: 3241, width: 1, height: 4 }] }
    expect(transform(outside, 'move', -42, 3181, 6)).toMatchObject({
      changes: { x: 0, y: 3200 },
      guideX: 30,
      guideY: undefined,
    })
    expect(transform({ ...frame, maxWidth: 122 }, 'width', 21, 0, 6).guideX).toBeUndefined()
    for (const tolerance of [0, 6]) {
      const result = transform({ ...frame, maxWidth: 122 }, 'width', 200, 0, tolerance)
      expect(result.box.width).toBe(122)
      expect(result.changes.width).toBe(30.5)
    }
    expect(transform(frame, 'resize', Infinity, NaN, 6).changes).toEqual({})
  })

  it('分数缩放计算得到的剩余宽度与父级右边界仅差浮点尾数时仍能对齐', () => {
    const limited = { ...frame, maxWidth: 360 - 1e-12 }
    expect(transform(limited, 'width', 257, 0, 6)).toMatchObject({ guideX: 430, changes: { width: 90 } })
  })
})

describe('拖动快照', () => {
  it('测量范围不超过项目节点上限', () => {
    const sheet = document.createElement('div')
    sheet.getBoundingClientRect = () => new DOMRect(0, 0, 600, 400)
    const layer = document.createElement('div')
    sheet.append(layer)
    const measure = vi.fn(() => new DOMRect(10, 10, 20, 20))
    for (let i = 0; i < 1010; i++) {
      const peer = document.createElement('div')
      peer.dataset.nodeId = String(i)
      peer.getBoundingClientRect = measure
      sheet.append(peer)
    }
    expect(measureTransform(sheet, layer, 100, true, true)?.siblings).toHaveLength(999)
    expect(measure).toHaveBeenCalledTimes(999)
  })

  it.each([50, 75, 100, 125, 150])('缩放 %i：只在请求时测量直接同级，实例按外框计', (zoom) => {
    const s = zoom / 100
    const sheet = document.createElement('div')
    const container = document.createElement('div')
    sheet.append(container)
    sheet.getBoundingClientRect = () => new DOMRect(-71, 15, 600 * s, 500 * s)
    const rect = (b: typeof box) => new DOMRect(-71 + b.left * s, 15 + b.top * s, b.width * s, b.height * s)
    container.getBoundingClientRect = () => rect(parent)
    const add = (id: string, b: typeof box, host = container) => {
      const item = document.createElement('div')
      if (id) item.dataset.nodeId = id
      item.getBoundingClientRect = vi.fn(() => rect(b))
      host.append(item)
      return item
    }
    const layer = add('active', box)
    const peer = add('instance', sibling)
    peer.className = 'yk-canvas-node yk-canvas-instance'
    peer.dataset.locked = 'true'
    const nested = add('source', box, peer)
    const decoration = add('', box)
    add('hidden', box).hidden = true
    add('empty', { ...box, height: 0 })
    add('invalid', { ...box, width: Infinity })
    expect(measureTransform(sheet, layer, zoom, true)?.siblings).toBeUndefined()
    expect(measureTransform(sheet, layer, zoom, false, true)?.siblings).toBeUndefined()
    expect(peer.getBoundingClientRect).not.toHaveBeenCalled()
    const measured = measureTransform(sheet, layer, zoom, true, true)!
    expect(measured.siblings).toEqual([sibling])
    expect(transform(measured, 'width', 24 - 6 / s, 0, 6 / s).guideX).toBe(194)
    expect(transform(measured, 'width', 24 - 7 / s, 0, 6 / s).guideX).toBeUndefined()
    expect(peer.getBoundingClientRect).toHaveBeenCalledTimes(1)
    expect(nested.getBoundingClientRect).not.toHaveBeenCalled()
    expect(decoration.getBoundingClientRect).not.toHaveBeenCalled()
    expect(measureTransform(sheet, layer, Infinity, true, true)).toBeNull()
  })
})
