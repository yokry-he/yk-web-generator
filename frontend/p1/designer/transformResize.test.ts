import { describe, expect, it } from 'vitest'
import { transform, transformPatch, type TransformFrame } from './transform'
import type { DesignNode } from './model'

const frame: TransformFrame = {
  parent: { left: 30, top: 40, width: 400, height: 300 },
  box: { left: 130, top: 120, width: 120, height: 60 },
  widthBase: 400,
  positioned: true,
}

describe('定位层八向缩放', () => {
  it('固定模式受 1–3200 像素约束，旧稿保留百分比和最小高度限制', () => {
    const fixed = { ...frame, widthMode: 'fixed', heightMode: 'fixed' } as const
    expect(transform(fixed, 'resize', -500, -500, 0).changes).toEqual({ widthPx: 1, heightPx: 1 })
    expect(transform(fixed, 'resize', 500, 5000, 0).changes).toEqual({ widthPx: 300, heightPx: 3200 })
    expect(transform({ ...frame, widthMode: 'percent', heightMode: 'auto' }, 'resize', 500, 5000, 0).changes)
      .toEqual({ width: 75, minHeight: 1600 })
  })

  it.each([
    ['left', { x: 20, width: 35 }],
    ['top', { y: 70, minHeight: 70 }],
    ['width', { width: 25 }],
    ['height', { minHeight: 50 }],
    ['top-left', { x: 20, y: 70, width: 35, minHeight: 70 }],
    ['top-right', { y: 70, width: 25, minHeight: 70 }],
    ['bottom-left', { x: 20, width: 35, minHeight: 50 }],
    ['resize', { width: 25, minHeight: 50 }],
  ] as const)('%s 只修改活动轴，固定对边', (handle, expected) => {
    expect(transform(frame, handle, -20, -10, 0).changes).toEqual(expected)
    expect(transform(frame, handle, 0, 0, 6, { centered: true, proportional: true }).changes).toEqual({})
  })

  it('自由层只写本端像素坐标，保留普通定位、桌面和其他覆盖', () => {
    const node: DesignNode = {
      id: 'a', kind: 'text', text: '', children: [],
      style: { position: 'absolute', x: 50, y: 40, freeX: 100, freeY: 80 }, tablet: { radius: 8 },
    }
    const { changes } = transform({ ...frame, free: true }, 'top-left', -20.5, -10.25, 0)
    expect(transformPatch(node, 'tablet', changes)).toEqual({
      tablet: { radius: 8, freeX: 79.5, freeY: 69.75, width: 35.125, minHeight: 70.25 },
    })
    expect(node.style.freeX).toBe(100)
  })

  it('反向越界不翻转，保持右下锚点，遵守自由层可见区和纵向坐标上限', () => {
    expect(transform(frame, 'top-left', -800, -400, 0).changes)
      .toEqual({ x: 0, y: 0, width: 55, minHeight: 140 })
    expect(transform(frame, 'top-left', 800, 400, 0).changes)
      .toEqual({ x: 54, y: 140, width: 1, minHeight: 0 })
    const free = { ...frame, free: true, box: { ...frame.box, left: 310, top: 3230 } }
    expect(transform(free, 'top-left', 500, 500, 0).changes)
      .toEqual({ freeX: 368, freeY: 3200, width: 8, minHeight: 50 })
    expect(transform(free, 'left', -100, 0, 0).changes).toEqual({ freeX: 180, width: 55 })
    expect(transform({ ...free, maxWidth: 160 }, 'left', -100, 0, 0).changes)
      .toEqual({ freeX: 240, width: 40 })
  })

  it('居中和等比可以叠加，两轴共用合法比例区间，不可越过父级', () => {
    const options = { centered: true, proportional: true }
    expect(transform(frame, 'top-right', 20, -3, 0, options).box)
      .toEqual({ left: 110, top: 110, width: 160, height: 80 })
    expect(transform(frame, 'height', 300, 10, 0, options).box)
      .toEqual({ left: 110, top: 110, width: 160, height: 80 })
    expect(transform(frame, 'top-left', -900, -900, 0, options).box)
      .toEqual({ left: 30, top: 70, width: 320, height: 160 })
    expect(transform(frame, 'left', -12, 400, 0, { centered: true }).changes)
      .toEqual({ x: 22, width: 36 })
    expect(transform({ ...frame, positioned: false }, 'resize', 30, 2, 0, options).changes)
      .toEqual({ width: 37.5, minHeight: 75 })
  })

  it('按活动边吸附同级、父级和自设线；居中缩放的容差仍按指针距离计算', () => {
    const target = {
      ...frame, siblings: [{ left: 75, top: 220, width: 20, height: 20 }],
      guides: [{ axis: 'y' as const, at: 96, id: 1 }],
    }
    expect(transform(target, 'top-left', -34, -22, 6)).toMatchObject({
      box: { left: 95, top: 96, width: 155, height: 84 },
      guideX: 95, guideY: 96, spanX: { gap: 40 },
    })
    expect(transform(target, 'left', -94, 0, 6).guideX).toBe(30)
    expect(transform(target, 'top', 0, -18, 6, { centered: true })).toMatchObject({
      guideY: 96, box: { top: 96, height: 108 },
    })
    expect(transform(target, 'top', 0, -17, 6, { centered: true }).guideY).toBeUndefined()
    expect(transform(target, 'top-left', -34, -22, 0)).toMatchObject({ guideX: undefined, guideY: undefined })
  })

  it('等比时只显示实际对齐的线，受限目标不能吸附', () => {
    const guides = [{ id: 1, axis: 'x' as const, at: 270 }, { id: 2, axis: 'y' as const, at: 194 }]
    const target = { ...frame, guides, parent: { ...frame.parent, height: 400 } }
    const result = transform(target, 'resize', 19, 10, 6, { proportional: true })
    expect(result).toMatchObject({ guideX: 270, guideY: undefined, box: { width: 140, height: 70 } })
    const bounded = transform({ ...target, maxWidth: 135 }, 'resize', 19, 10, 6, { proportional: true })
    expect(bounded).toMatchObject({ guideX: undefined, guideY: undefined, box: { width: 135, height: 67.5 } })
  })

  it('长宽差大的框跨过对角线时，等比缩放不因主轴切换而跳变', () => {
    const wide = { ...frame, box: { ...frame.box, width: 240, height: 40 } }
    const resize = (dx: number, dy: number) =>
      transform(wide, 'resize', dx, dy, 0, { proportional: true }).box
    expect(resize(6, 5.99).width).toBeCloseTo(275.94)
    expect(resize(6, 6.01).width).toBeCloseTo(276.06)
    expect(resize(-6, -5.99).width).toBeCloseTo(204.06)
    expect(resize(6, -1).width).toBeCloseTo(240)
  })
})
