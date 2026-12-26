import { describe, expect, it } from 'vitest'
import { breakpoints, devices, previewPercent, previewPreferences, previewPresets, toggleDevice, validWidth } from './breakpointPreview'

describe('多断点对照', () => {
  it('自定义组合只记忆三档宽度和设备，重开时去重排序并逐档检查项目范围', () => {
    const widths = { mobile: 412, tablet: 901, desktop: 1536 }
    const saved = JSON.stringify({ widths, selected: ['desktop', 'mobile', 'desktop', 'unknown'], pageId: 'ignored' })
    expect(previewPreferences(saved)).toEqual({ widths, selected: ['mobile', 'desktop'] })
    expect(previewPreferences(saved, { mobile: 400, tablet: 1600 }).widths)
      .toEqual({ mobile: 390, tablet: 901, desktop: 1601 })
    expect(previewPreferences(JSON.stringify({ widths: { mobile: '355', tablet: 850.5, desktop: 2561 }, selected: [] })))
      .toEqual(previewPreferences(null))
    expect(previewPreferences('{"selected":"mobile","widths":null}')).toEqual(previewPreferences(null))
  })
  it('极限分界保留单像素范围，空值、小数、越界不能套用', () => {
    for (const limits of [{ mobile: 320, tablet: 321 }, { mobile: 2558, tablet: 2559 }]) {
      const presets = previewPresets(limits)
      for (const device of devices) {
        const range = presets[device]
        for (const value of [range.min, range.max, range.width]) expect(validWidth(value, range)).toBe(true)
        for (const value of [null, NaN, range.min - 1, range.max + 1, range.min + 0.1])
          expect(validWidth(value, range)).toBe(false)
      }
    }
  })
  it('所有画布宽度与独立预览分界一致，包含相邻边界像素', () => {
    expect(devices.map((key) => breakpoints[key].width)).toEqual([390, 768, 1440])
    expect(devices.flatMap((key) => breakpoints[key].sizes)).toEqual(expect.arrayContaining([700, 701, 1024, 1025]))
    for (const key of devices) {
      const { sizes, width } = breakpoints[key]
      expect(sizes).toContain(width)
      for (const size of sizes) {
        expect(size <= 700 ? 'mobile' : size <= 1024 ? 'tablet' : 'desktop').toBe(key)
      }
    }
  })
  it('适宽不放大，也不因像素取整超过容器；固定缩放允许滚动', () => {
    for (const key of devices) {
      for (const size of breakpoints[key].sizes) {
        for (const available of [260, 302.5, 380, 516.75, 768, 2048]) {
          const zoom = previewPercent('fit', available, size)
          expect(size * zoom / 100).toBeLessThanOrEqual(available)
          expect(zoom).toBeGreaterThan(0)
          expect(zoom).toBeLessThanOrEqual(100)
          expect(previewPercent(125, available, size)).toBe(125)
        }
      }
    }
    expect(previewPercent('fit', 360, 1440)).toBe(25)
    expect(previewPercent('fit', 800, 390)).toBe(100)
  })
  it('可任意组合但不能关闭最后一栏，重新加入时按设备顺序排列', () => {
    const pair = toggleDevice(devices, 'tablet')
    expect(pair).toEqual(['mobile', 'desktop'])
    const one = toggleDevice(pair, 'mobile')
    expect(toggleDevice(one, 'desktop')).toEqual(['desktop'])
    expect(toggleDevice(toggleDevice(one, 'tablet'), 'mobile')).toEqual(['mobile', 'tablet', 'desktop'])
    expect(devices).toEqual(['mobile', 'tablet', 'desktop'])
  })
})
