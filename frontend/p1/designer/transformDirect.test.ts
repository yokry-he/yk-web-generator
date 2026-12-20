// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { directGrips, directPatch, projectGrip } from './transformDirect'
import type { DesignNode } from './model'

const node: DesignNode = {
  id: 'a', kind: 'section', text: '', children: [],
  style: { padding: 20, paddingRight: 8, gap: 12, radius: 8 },
  tablet: { paddingLeft: 0, width: 70 },
}
const box = { width: 500, height: 280, left: 15, top: 45 }
const layer = document.createElement('div')

describe('画布样式手柄', () => {
  it('自由层或绝对定位层的八个尺寸命中区都不遮挡直调手柄', () => {
    for (const scale of [0.5, 1, 1.5]) {
      const grips = directGrips(layer, box, scale, 'section', { padding: 8 }, false, true)
      expect(grips.some(({ field }) => field === 'radius')).toBe(true)
      expect(grips.filter(({ field }) => field.startsWith('padding'))).toHaveLength(4)
      for (const grip of grips) {
        for (const x of [0, box.width / 2, box.width]) {
          for (const y of [0, box.height / 2, box.height])
            expect(Math.max(Math.abs(grip.x - x), Math.abs(grip.y - y)) * scale).toBeGreaterThanOrEqual(23)
        }
      }
    }
  })

  it('向内增加右、下内距，单次补丁只替换本端对应分项', () => {
    const grips = directGrips(layer, box, 1, node.kind, { ...node.style, ...node.tablet })
    const right = grips.find((g) => g.field === 'paddingRight')!
    const bottom = grips.find((g) => g.field === 'paddingBottom')!
    const left = grips.find((g) => g.field === 'paddingLeft')!
    expect(left.initial).toBe(0)
    expect(directPatch(node, 'tablet', projectGrip(right, -3, 55))).toEqual({
      tablet: { paddingLeft: 0, width: 70, paddingRight: 11 },
    })
    expect(projectGrip(bottom, -80, -300).value).toBe(160)
    expect(projectGrip(bottom, 0, 100).value).toBe(0)
    expect(node.style.paddingRight).toBe(8)
  })

  it('旧简写超出分项范围或有小数时，未移动、横向抖动和锁定不落盘', () => {
    const grip = directGrips(layer, box, 1, 'section', { padding: 184.5 }).find((g) => g.field === 'paddingTop')!
    for (const dy of [0, -0.2, 8, NaN]) {
      expect(directPatch(node, 'desktop', projectGrip(grip, 42, dy))).toBeNull()
    }
    expect(directPatch({ ...node, locked: true }, 'desktop', projectGrip(grip, 0, -50))).toBeNull()
  })

  it('短文本的四边手柄避开右侧变宽、中央双击区，极小尺寸不强塞手柄', () => {
    for (const scale of [0.5, 1, 1.5]) {
      const grips = directGrips(layer, { ...box, height: 50 }, scale, 'heading', {})
      expect(grips.filter(({ field }) => field.startsWith('padding'))).toHaveLength(4)
      for (const grip of grips) {
        for (const x of [box.width / 2, box.width]) {
          expect(Math.max(Math.abs(grip.x - x), Math.abs(grip.y - 25)) * scale).toBeGreaterThanOrEqual(23)
        }
      }
    }
    expect(directGrips(layer, { ...box, height: 20 }, 1, 'heading', {})).toEqual([])
  })

  it('圆角有分项（包括零）时只改目标角；否则使用统一圆角', () => {
    const all = directGrips(layer, box, 1, 'button', {})
    expect(all.find((g) => g.field === 'radius')?.initial).toBe(6)
    const split = directGrips(layer, box, 1, 'section', { radius: 15, radiusTopLeft: 0 })
    expect(split.filter((g) => g.field.startsWith('radius'))).toHaveLength(4)
    expect(split.some((g) => g.field === 'radius')).toBe(false)
    const grip = split.find((g) => g.field === 'radiusBottomRight')!
    expect(directPatch(node, 'tablet', projectGrip(grip, -10, -10))).toEqual({
      tablet: { ...node.tablet, radiusBottomRight: 25 },
    })
  })

  it('取实际流式子项之间的间隔，忽略绝对定位；缩放后仍按设计像素改行列', () => {
    const grid = document.createElement('div')
    grid.getBoundingClientRect = () => new DOMRect(30, -150, 250, 140)
    for (const [x, y] of [[0, 0], [42, 0], [130, 0], [0, 70]]) {
      const child = document.createElement('div')
      if (x === 42) child.style.position = 'absolute'
      child.getBoundingClientRect = () => new DOMRect(30 + x, -150 + y, 120, 60)
      grid.append(child)
    }
    const grips = directGrips(grid, box, 0.5, 'section', { columns: 2, gap: 20, columnGap: 0 })
    const row = grips.find((g) => g.field === 'rowGap')!
    const column = grips.find((g) => g.field === 'columnGap')!
    expect(row.y).toBe(130)
    expect(column.x).toBe(250)
    expect(projectGrip(row, 100, 200).value).toBe(120)
    expect(projectGrip(column, 15, 50).value).toBe(15)
  })
})
