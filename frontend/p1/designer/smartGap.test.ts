import { describe, expect, it } from 'vitest'
import { transform, type TransformFrame } from './transform'

const rect = (left: number, top = 90, width = 40, height = 40) => ({ left, top, width, height })
const frame: TransformFrame = {
  parent: rect(30, 40, 500, 500), widthBase: 500, positioned: true,
  box: rect(150), siblings: [rect(100), rect(260)],
}

describe('邻层等距吸附', () => {
  it('大选区跨两排或只擦过邻层时不产生等距磁力，细线同排仍能居中', () => {
    const split = { ...frame, box: rect(150, 90, 40, 180), siblings: [rect(100), rect(260, 200)] }
    const move = transform(split, 'move', 28, 0, 6)
    expect(move.box.left).toBe(178)
    expect(move.gaps.some(g => g.equal)).toBe(false)
    const grazing = { ...frame, box: rect(150, 129.75) }
    expect(transform(grazing, 'move', 28, 0, 6).box.left).toBe(178)
    const fine = { ...frame, box: rect(150, 129, 40, 1) }
    expect(transform(fine, 'move', 28, 0, 6).box.left).toBe(180)
  })

  it('斜拖后纵向对齐到行外，不再承接上一行的水平等距', () => {
    const move = transform(frame, 'move', 28, 39, 6)
    expect(move.box).toMatchObject({ left: 178, top: 130 })
    expect(move.guideY).toBe(130)
    expect(move.gaps).toEqual([])
  })

  it.each([0.5, 1, 1.5, 2])('缩放 %s 倍只在 6 屏幕像素内居中，坐标和净距使用逻辑像素', scale => {
    const move = (px: number) => transform(frame, 'move', 30 - px / scale, 0, 6 / scale)
    const result = move(6)
    expect(result.changes).toEqual({ x: 30 })
    expect(result.guideX).toBeUndefined()
    expect(result.gaps).toEqual([
      { axis: 'x', start: 140, end: 180, cross: 110, equal: true },
      { axis: 'x', start: 220, end: 260, cross: 110, equal: true },
    ])
    expect(move(7).box.left).toBe(180 - 7 / scale)
    expect(move(7).gaps.map(g => g.equal)).toEqual([false, false])
  })

  it('手动线等距或更近时优先，更远时不抢占；暂停后不留间距和参考线', () => {
    const guided = (at: number, tolerance = 6) =>
      transform({ ...frame, guides: [{ id: 1, axis: 'x', at }] }, 'move', 28, 0, tolerance)
    expect(guided(176)).toMatchObject({ guideX: 176, box: { left: 176 } })
    expect(guided(177).guideX).toBe(177)
    expect(guided(175)).toMatchObject({ guideX: undefined, box: { left: 180 } })
    expect(guided(177, 0)).toMatchObject({ guideX: undefined, box: { left: 178 }, gaps: [] })
  })

  it('自由布局纵向延续前两层间距，只高亮相等的两段', () => {
    const free = { ...frame, free: true, siblings: [rect(150, 60), rect(150, 140), rect(150, 330)] }
    const result = transform(free, 'move', 0, 126, 6)
    expect(result.changes).toEqual({ freeY: 180 })
    expect(result.gaps.map(g => [g.axis, g.start, g.end, g.equal])).toEqual([
      ['y', 180, 220, true], ['y', 260, 330, false], ['y', 100, 140, true],
    ])
  })

  it('延续右侧间距，拒绝通过跨排邻层串联其他行', () => {
    const right = { ...frame, siblings: [rect(260, 90, 40, 140), rect(340)] }
    expect(transform(right, 'move', 26, 0, 6).box.left).toBe(180)
    const across = { ...right, siblings: [right.siblings[0], rect(340, 190)] }
    const result = transform(across, 'move', 26, 0, 6)
    expect(result.box.left).toBe(176)
    expect(result.gaps).toEqual([{ axis: 'x', start: 216, end: 260, cross: 110, equal: false }])
  })

  it('左右手柄只调整活动边，居中缩放和超出最大宽度的候选不参与', () => {
    const reverse = transform({ ...frame, box: rect(150, 90, 70) }, 'left', 26, 0, 6)
    expect(reverse.box).toEqual(rect(180))
    expect(reverse.changes).toEqual({ x: 30, width: 8 })
    const forward = { ...frame, box: rect(180, 90, 20) }
    expect(transform(forward, 'width', 16, 0, 6).box).toEqual(rect(180))
    expect(transform({ ...forward, maxWidth: 38 }, 'width', 16, 0, 6).box.width).toBe(36)
    expect(transform(forward, 'width', 8, 0, 6, { centered: true }).box.width).toBe(36)
  })

  it('对角等比缩放比较等距与参考线的实际倍率，只标最终框', () => {
    const target = { ...frame, box: rect(180, 90, 20, 20), siblings: [rect(100, 80), rect(260, 80)] }
    const resize = (at: number) => transform({ ...target, guides: [{ id: 1, axis: 'y', at }] },
      'resize', 18, 18, 6, { proportional: true })
    expect(resize(124)).toMatchObject({ box: rect(180), guideY: undefined })
    expect(resize(127)).toMatchObject({ box: rect(180, 90, 37, 37), guideY: 127 })
    expect(resize(127).gaps.every(g => !g.equal)).toBe(true)
  })
})
