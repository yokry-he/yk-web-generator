// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { DesignNode } from './model'
import { measureTransform, transform, transformPatch } from './transform'

const frame = {
  parent: { left: 30, top: 40, width: 400, height: 300 },
  box: { left: 70, top: 60, width: 100, height: 60 },
  widthBase: 400,
}

describe('画布变换坐标', () => {
  it('不等宽网格以实际起列及跨度计算百分比，扣除定位用的外边距', () => {
    const sheet = document.createElement('div')
    const parent = document.createElement('div')
    const layer = document.createElement('div')
    document.body.append(sheet)
    sheet.append(parent)
    parent.append(layer)
    parent.dataset.columns = '3'
    layer.dataset.columnSpan = '2'
    parent.style.cssText = 'display: grid; grid-template-columns: 80px 140px 160px; column-gap: 10px'
    layer.style.marginLeft = '16px'
    sheet.getBoundingClientRect = () => new DOMRect(0, 0, 500, 400)
    parent.getBoundingClientRect = sheet.getBoundingClientRect
    layer.getBoundingClientRect = () => new DOMRect(132.5, 0, 125, 75)
    const grid = measureTransform(sheet, layer, 125, false)!
    sheet.remove()
    expect(grid.widthBase).toBe(310)
    expect(transform(grid, 'width', 55, 0, 0).changes).toEqual({ width: 50 })
  })

  it.each([50, 75, 100, 125, 150])('缩放 %i：绝对定位使用内边距盒，流式网格使用单列内容宽', (zoom) => {
    const scale = zoom / 100
    const sheet = document.createElement('div')
    const parent = document.createElement('div')
    const layer = document.createElement('div')
    document.body.append(sheet)
    sheet.append(parent)
    parent.append(layer)
    parent.style.cssText = 'border: 2px solid; padding: 10px; column-gap: 20px'
    parent.dataset.columns = '2'
    sheet.getBoundingClientRect = () => new DOMRect(40, -80, 600 * scale, 500 * scale)
    parent.getBoundingClientRect = () => new DOMRect(40 + 28 * scale, -80 + 38 * scale, 404 * scale, 304 * scale)
    layer.getBoundingClientRect = () => new DOMRect(40 + 70 * scale, -80 + 60 * scale, 100 * scale, 60 * scale)
    const absolute = measureTransform(sheet, layer, zoom, true)
    const grid = measureTransform(sheet, layer, zoom, false)!
    sheet.remove()
    expect(absolute).toEqual(frame)
    expect(grid.parent).toEqual({ left: 40, top: 50, width: 380, height: 280 })
    expect(grid.widthBase).toBe(180)
    expect(transform(grid, 'width', 35, 10, 0).changes).toEqual({ width: 75 })
  })

  it('移动对齐父级左上、中线和右下，距离按逻辑像素计算', () => {
    for (const [dx, dy, x, y, guideX, guideY] of [
      [-37, -17, 0, 0, 30, 40],
      [107, 103, 37.5, 120, 230, 190],
      [257, 217, 75, 240, 430, 340],
    ]) {
      const result = transform(frame, 'move', dx, dy, 4)
      expect(result).toMatchObject({ changes: { x, y }, guideX, guideY })
      expect(result.box).toEqual({ ...frame.box, left: 30 + x * 4, top: 40 + y })
    }
    expect(transform(frame, 'move', 107, 103, 2).changes).toEqual({ x: 36.75, y: 123 })
  })

  it('右边、下边可分别吸附，也可同时调整；不动的轴不产生覆盖', () => {
    expect(transform(frame, 'resize', 62, 218, 4)).toMatchObject({
      changes: { width: 40, minHeight: 280 },
      guideX: 230,
      guideY: 340,
    })
    expect(transform(frame, 'height', 23, 0.5, 0).changes).toEqual({ minHeight: 60.5 })
    expect(transform(frame, 'width', 0.5, 100, 0).changes).toEqual({ width: 25.125 })
    expect(transform(frame, 'resize', 0, 0, 6).changes).toEqual({})
    expect(transform(frame, 'move', 0, 1, 0).changes).toEqual({ y: 21 })
  })

  it('裁剪到模型范围，而非将绝对定位限制在父级内部', () => {
    expect(transform(frame, 'move', -500, -500, 4).changes).toEqual({ x: 0, y: 0 })
    expect(transform(frame, 'move', 500, 5000, 4).changes).toEqual({ x: 100, y: 3200 })
    expect(transform(frame, 'resize', -500, -500, 4).changes).toEqual({ width: 1, minHeight: 0 })
    expect(transform(frame, 'resize', 500, 5000, 4).changes).toEqual({ width: 100, minHeight: 1600 })
  })
})

describe('设备补丁', () => {
  const node: DesignNode = {
    id: 'a',
    kind: 'text',
    text: '',
    children: [],
    style: { position: 'absolute', width: 25, x: 10, y: 20 },
    tablet: { x: 30, opacity: 60 },
    mobile: { position: 'flow', padding: 8 },
  }

  it('只替换目标设备对象，保留已有字段并独立继承桌面值', () => {
    expect(transformPatch(node, 'mobile', { width: 25 })).toBeNull()
    expect(transformPatch(node, 'tablet', { y: 22 })).toEqual({ tablet: { ...node.tablet, y: 22 } })
    expect(transformPatch(node, 'mobile', { width: 48 })).toEqual({ mobile: { ...node.mobile, width: 48 } })
    expect(transformPatch(node, 'desktop', { x: 20 })).toEqual({ style: { ...node.style, x: 20 } })
    expect(node.style.x).toBe(10)
    expect(node.tablet?.y).toBeUndefined()
  })

  it('忽略锁定图层、流式移动、未改变的继承值和空操作', () => {
    expect(transformPatch({ ...node, locked: true }, 'desktop', { width: 90 })).toBeNull()
    expect(transformPatch(node, 'mobile', { x: 12 })).toBeNull()
    expect(transformPatch(node, 'tablet', { width: 25, x: 30 })).toBeNull()
    expect(transformPatch(node, 'desktop', {})).toBeNull()
  })
})
