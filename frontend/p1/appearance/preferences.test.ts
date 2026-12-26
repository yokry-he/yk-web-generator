// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { applyLook, defaults, isDark, normalizeLook, safeImage, swatches } from './preferences'
import { representativeColors } from './wallpaper'

afterEach(() => {
  vi.unstubAllGlobals()
  const root = document.documentElement
  for (const key of Object.keys(root.dataset)) delete root.dataset[key]
  root.removeAttribute('style')
  root.removeAttribute('lang')
})

it('仅整组旧默认偏好迁移为暖橙顶栏，其他布局和减弱动效保持有效', () => {
  const old = { style: 'paper', layout: 'sidebar', density: 'comfortable', motion: 'auto' }
  expect(normalizeLook(old)).toEqual(defaults)
  expect(normalizeLook({ ...old, style: 'mint' })).toMatchObject({ style: 'sky-mint', layout: 'sidebar' })
  expect(normalizeLook({ ...old, style: 'ink', motion: 'reduce' })).toMatchObject({
    style: 'morning-azure',
    layout: 'sidebar',
    mode: 'dark',
    motion: 'reduce',
  })
  expect(normalizeLook({ ...defaults, layout: 'sidebar' }).layout).toBe('sidebar')
})

it('偏好损坏时仅回退非法字段，不将未知字段带回会话', () => {
  const data = {
    layout: 'rail',
    mode: 'night',
    style: 'constructor',
    lang: 'ja',
    radius: 'default',
    width: 'invalid',
    wallpaperBlur: -5,
    wallpaperScrim: Infinity,
    wallpaperGlass: 150,
    wallpaperExtracted: { primary: '#000' },
    wallpaperCustom: 'javascript:alert(1)',
    extra: 1,
  }
  expect(normalizeLook(data)).toEqual({
    ...defaults,
    layout: 'rail',
    lang: 'ja',
    wallpaperBlur: 0,
    wallpaperGlass: 95,
  })
  expect(normalizeLook(null)).toEqual(defaults)
})

it('跟随系统并优先减少动画；切回浅色清理壁纸并保留新的语言和字号', () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true })),
  )
  const darkLook = normalizeLook({ ...defaults, visualStyle: 'wallpaper', mode: 'system', surface: 'glass' })
  expect(isDark(darkLook)).toBe(true)
  applyLook(darkLook, true)
  const { dataset, style } = document.documentElement
  expect(dataset).toMatchObject({
    theme: 'ink',
    motion: 'reduce',
    layout: 'topnav',
    visualStyle: 'wallpaper',
  })
  expect(style.getPropertyValue('--wallpaper')).toContain('login-ink-1536.webp')
  expect(style.getPropertyValue('--canvas')).toBe('#0b0f1a')
  applyLook({ ...defaults, lang: 'en', fontScale: 'lg', radius: 'soft' }, false)
  expect(dataset).toMatchObject({ theme: 'paper', motion: 'spring', fontScale: 'lg' })
  expect(style.getPropertyValue('--radius')).toBe('16px')
  expect(style.getPropertyValue('--wallpaper')).toBe('none')
  expect(document.documentElement.lang).toBe('en')
})

it('预置色板可逐个切换，图片提取的颜色仅在背景图模式使用', () => {
  const { style } = document.documentElement
  for (const [key, [primary, secondary]] of Object.entries(swatches)) {
    const look = normalizeLook({
      style: key,
      wallpaperExtracted: { primary: '#ffffff', secondary: '#444444' },
    })
    applyLook(look, false)
    expect(style.getPropertyValue('--primary')).toBe(primary)
    expect(style.getPropertyValue('--secondary')).toBe(secondary)
    applyLook({ ...look, visualStyle: 'wallpaper' }, false)
    expect(style.getPropertyValue('--primary')).toBe('#ffffff')
    expect(style.getPropertyValue('--accent')).not.toBe('#ffffff')
  }
})

it('校验自定义壁纸来源，拒绝登录凭据、脚本及非图片数据', () => {
  expect(safeImage('https://cdn.example.com/photo.jpg')).toBe('https://cdn.example.com/photo.jpg')
  expect(safeImage('data:image/png;base64,AQ==')).toBe('data:image/png;base64,AQ==')
  for (const value of [
    'https://',
    '//cdn.example.com',
    'file:///local',
    'https://admin@example.com/x',
    'data:image/svg+xml;base64,AQ==',
    'data:text/html,html',
    'javascript:alert(1)',
    null,
  ]) {
    expect(safeImage(value)).toBe('')
  }
})

it('取色排除透明像素，使用高频主色与差异较大的副色', () => {
  expect(
    representativeColors(
      new Uint8ClampedArray([254, 0, 0, 255, 252, 0, 0, 255, 0, 0, 250, 255, 0, 255, 0, 64]),
    ),
  ).toEqual({ primary: '#fd0000', secondary: '#0000fa' })
  expect(() => representativeColors(new Uint8ClampedArray(4))).toThrow('像素')
})

it('所有主题提示框都跟随明暗与色板，文字对比度至少为 4.5:1', () => {
  function luminance(token: string) {
    const color = document.documentElement.style.getPropertyValue(token)
    const [r, g, b] = [1, 3, 5].map((index) => {
      const v = parseInt(color.slice(index, index + 2), 16) / 255
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  for (const mode of ['light', 'dark'] as const) {
    const backgrounds = new Set<string>()
    for (const style of Object.keys(swatches)) {
      applyLook(normalizeLook({ ...defaults, style, mode }), false)
      const background = luminance('--tooltip-surface')
      const text = luminance('--tooltip-text')
      const [bright, dim] = mode === 'light' ? [background, text] : [text, background]
      expect((bright + 0.05) / (dim + 0.05)).toBeGreaterThanOrEqual(4.5)
      backgrounds.add(document.documentElement.style.getPropertyValue('--tooltip-surface'))
    }
    expect(backgrounds.size).toBe(Object.keys(swatches).length)
  }
})
