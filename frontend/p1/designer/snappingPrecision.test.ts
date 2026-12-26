// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CanvasMeasure from './CanvasMeasure.vue'
import { transform } from './transform'
import { distributionRails, distributionRuns, measureAxes, snappingMarks } from './snappingMarks'
import { snapAxis } from './snapping'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

const box = { left: 40, top: 40, width: 60, height: 40 }
const peer = { left: 200, top: 160, width: 160, height: 100 }
const frame = {
  box, free: true, widthBase: 800, siblings: [peer],
  parent: { left: 0, top: 0, width: 800, height: 600 },
}
describe('自由拖动的跨排候补', () => {
  it.each([0.5, 0.75, 1, 1.25, 2])('缩放 %s 倍：中点与端点双向对齐，阈值按屏幕像素计算', scale => {
    const move = (error: number) => transform(frame, 'move', 130 - error / scale, 0, 6 / scale)
    expect(move(6)).toMatchObject({
      guideX: 200, changes: { freeX: 170 }, spanX: { start: 40, length: 220, gap: 80 },
    })
    expect(move(7).guideX).toBeUndefined()
    expect(transform(frame, 'move', 240 + 3 / scale, 0, 6 / scale))
      .toMatchObject({ guideX: 280, changes: { freeX: 280 } })
    expect(transform(frame, 'move', 0, 100 - 3 / scale, 6 / scale))
      .toMatchObject({ guideY: 160, changes: { freeY: 140 } })
  })

  it('同排、非自由、关闭吸附和拉伸不引入新的中点磁力', () => {
    expect(transform(frame, 'move', 129, 0, 0).guideX).toBeUndefined()
    expect(transform({ ...frame, free: false }, 'move', 129, 0, 6).guideX).toBeUndefined()
    expect(transform({ ...frame, box: { ...box, top: 155 } }, 'move', 129, 0, 6).guideX).toBeUndefined()
    expect(transform(frame, 'width', 69, 0, 6).guideX).toBeUndefined()
  })

  it('手动线、普通对齐和等距均优先于精确命中的跨排候补', () => {
    expect(transform({ ...frame, guides: [{ id: 1, at: 174, axis: 'x' }] }, 'move', 130, 0, 6).guideX).toBe(174)
    const near = { ...peer, top: 120, left: 174 }
    for (const siblings of [[peer, near], [near, peer]])
      expect(transform({ ...frame, siblings }, 'move', 130, 0, 6).guideX).toBe(174)
    const siblings = [peer, { ...box, left: 60 }, { ...box, left: 288 }]
    const move = transform({ ...frame, siblings }, 'move', 130, 0, 6)
    expect(move.box.left).toBe(174)
    expect(move.gaps.filter(gap => gap.equal).map(gap => gap.end - gap.start)).toEqual([54, 54])
  })

  it('精确对齐时千层快照只扫描一遍，跳过等距预选且保留同位手动线', () => {
    const siblings = Array.from({ length: 999 }, (_, i) => ({ ...peer, left: 200 + i }))
    const scans = vi.spyOn(siblings, Symbol.iterator)
    const result = snapAxis({ ...frame, siblings, guides: [{ id: 1, at: 200, axis: 'x' }] },
      'x', { ...box, left: 200 }, 6)
    expect(result).toMatchObject({ guide: 200, peer: undefined })
    expect(scans).toHaveBeenCalledOnce()
  })
})

describe('实时标注', () => {
  const gap = (start: number, size: number, cross = 30) =>
    ({ axis: 'x' as const, start, end: start + size, cross, equal: false })
  it('局部等距按连续段连接，保留不等距间隔，支持逆序延续和画布原点偏移', () => {
    const gaps = distributionRuns([gap(0, 10), gap(40, 10), gap(80, 30), gap(140, 10)])
    expect(gaps.map(g => g.equal)).toEqual([true, true, false, false])
    expect(distributionRails(gaps.reverse(), 0.5, { x: 4, y: 8 }))
      .toEqual([{ left: '9px', top: '23px', width: '15px' }])
    expect(distributionRails(distributionRuns([gap(0, 10), gap(40, 10, 60)]), 1)).toEqual([])
    const vertical = distributionRuns([gap(0, 10), gap(40, 10)]).map(g => ({ ...g, axis: 'y' as const }))
    expect(distributionRails(vertical, 2)).toEqual([{ left: '60px', top: '20px', height: '60px' }])
  })

  it('密集标注上下交错，靠边放入纸张内，优先显示等距值', () => {
    const gaps = [gap(35, 8), ...distributionRuns([gap(0, 8), gap(20, 8)])]
    const area = { width: 90, height: 80 }
    const marks = snappingMarks(gaps, 1, undefined, area)
    expect(marks.map(m => m.label?.top)).toEqual(['-16px', '16px', undefined])
    expect(parseFloat(marks[0].label!.left)).toBeGreaterThan(15)
    const edge = snappingMarks([{ ...gap(10, 8, 88), axis: 'y' }], 1, undefined, area)
    expect(parseFloat(edge[0].label!.left)).toBeLessThan(0)
    expect(snappingMarks([gap(0, 8, 20)], 1, undefined, area)[0].label?.top).toBe('16px')
  })

  it('斜向标注避开斜边，反向拖至纸张边缘时优先留在纸内', () => {
    const axes = measureAxes({ x: 150, y: 160 }, { x: 60, y: 40 })
    const [x, y] = snappingMarks(axes, 1, undefined, { width: 200, height: 200 }, true)
    expect(x.label?.top).toBe('16px')
    expect(parseFloat(y.label!.left)).toBeLessThan(0)
    const [bottom, left] = snappingMarks(axes, 1, { x: -55, y: 30 }, { width: 200, height: 200 }, true)
    expect(bottom.label?.top).toBe('-16px')
    expect(parseFloat(left.label!.left)).toBeGreaterThan(0)
  })

  it('同帧合并高频测距，逆向拖动即时标注两轴，松手读最终点并丢弃待处理帧', async () => {
    vi.useFakeTimers()
    const sheet = document.createElement('div')
    document.body.append(sheet)
    const read = vi.fn(() => new DOMRect(20, 40, 600, 400))
    sheet.getBoundingClientRect = read
    const wrapper = mount(CanvasMeasure, { props: { sheet, zoom: 50 } })
    const pad = sheet.querySelector<HTMLElement>('.measure-pad')!
    pad.setPointerCapture = vi.fn()
    pad.hasPointerCapture = () => false
    const send = (name: string, x: number, y: number) => pad.dispatchEvent(new PointerEvent('pointer' + name,
      { pointerId: 1, button: 0, clientX: x, clientY: y }))
    send('down', 220, 190)
    await nextTick()
    read.mockClear()
    for (let i = 1; i <= 50; i++) send('move', 220 - i, 190 - i * 2)
    vi.advanceTimersToNextFrame()
    await nextTick()
    expect(read).toHaveBeenCalledOnce()
    const labels = () => [...sheet.querySelectorAll('.measure-axis')].map(el => el.textContent)
    expect(labels()).toEqual(['100', '200'])
    send('move', 130, 70)
    send('up', 190, 150)
    vi.advanceTimersToNextFrame()
    await nextTick()
    expect(labels()).toEqual(['60', '80'])
    expect(wrapper.text()).toContain('距离 100 px')
    expect(read).toHaveBeenCalledTimes(2)
  })
})
