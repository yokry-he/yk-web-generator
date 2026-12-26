import { expect, it } from 'vitest'
import { palettes, resolvePalette } from './workbenchPalette'

const hex = /^#[0-9a-f]{6}$/

// 从输出的十六进制颜色独立复算，不依赖解析器内部的亮度或混色函数。
function contrast(a: string, b: string): number {
  function luminance(color: string) {
    return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
      const offset = 1 + 2 * index
      const c = Number.parseInt(color.slice(offset, offset + 2), 16) / 255
      return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    }, 0)
  }
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

it('按中文分组列出 24 套主题，仅夜色组默认深色', () => {
  const groups = {
    自然: ['mint', 'celadon', 'sage', 'sky', 'olive', 'seaSalt'],
    商务: ['minimal', 'cobalt', 'glacier', 'indigo', 'silver', 'peacock'],
    柔彩: ['sakura', 'peach', 'lavender', 'apricot', 'lemon', 'macaron'],
    夜色: ['midnight', 'deepSea', 'forest', 'nebula', 'obsidian', 'amber'],
  }
  expect(palettes).toHaveLength(24)
  for (const [group, ids] of Object.entries(groups)) {
    expect(palettes.filter((p) => p.group === group).map((p) => p.id)).toEqual(ids)
  }
  for (const preset of palettes) {
    expect(preset.name).toMatch(/\p{Script=Han}/u)
    expect(preset.accent).toMatch(hex)
    expect(preset.dark).toBe(preset.group === '夜色')
  }
})

it.each(palettes)('$name 的明暗模式和自定义主色均满足文字对比度', ({ id, accent }) => {
  for (const dark of [false, true]) {
    expect(resolvePalette(id, dark)).toEqual(resolvePalette(id, dark, accent))
    for (const override of [undefined, '#000000', '#FFFFFF', '#777777', '#fF00aA']) {
      const colors = resolvePalette(id, dark, override)
      for (const value of Object.values(colors)) expect(value).toMatch(hex)
      expect(contrast(colors.primary, colors.on)).toBeGreaterThanOrEqual(4.5)
      for (const bg of [colors.bg, colors.surface]) {
        for (const fg of [colors.text, colors.muted, colors.primary]) {
          expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  }
})

it('保留原引擎的混色舍入和夜色专属背景，自定义主色不污染预设', () => {
  expect(resolvePalette('mint', false, '#0000FF').primary).toBe('#0000ff')
  expect(resolvePalette('mint', false)).toEqual({
    bg: '#f0fdf9', surface: '#fcfffe', text: '#122f29', muted: '#59716c',
    primary: '#0b7e58', on: '#ffffff', line: '#d4dcda',
  })
  expect(resolvePalette('deepSea', true)).toEqual({
    bg: '#101827', surface: '#1c2941', text: '#eff6ff', muted: '#a8afba',
    primary: '#60a5fa', on: '#000000', line: '#404c61',
  })
})

it.each(['', 'missing', 'ocean', '__proto__', 'constructor'])('拒绝非目录主题 "%s"', (id) => {
  expect(() => resolvePalette(id, false)).toThrow(RangeError)
})

it.each(['', 'fff000', '#abc', '#12345678', '#gggggg', ' #012345', '#012345\n'])('拒绝非法主色 "%s"', (accent) => {
  expect(() => resolvePalette('mint', false, accent)).toThrow(TypeError)
})

it('拒绝运行时传入的错误类型', () => {
  // @ts-expect-error 模拟未经过类型检查的外部配置。
  expect(() => resolvePalette('mint', 'false')).toThrow(TypeError)
  // @ts-expect-error 不允许把数组隐式转换为颜色字符串。
  expect(() => resolvePalette('mint', true, ['#abcdef'])).toThrow(TypeError)
})
