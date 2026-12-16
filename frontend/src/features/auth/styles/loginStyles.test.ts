// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { builtInLoginVisuals, loginThemeOverrides, loginThemeStyle } from '../brandAssets'

function channels(hex: string) {
  return hex.slice(1).match(/../g)!.map(pair => Number.parseInt(pair, 16) / 255)
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(foreground: string, background: string | number[]) {
  const a = luminance(channels(foreground))
  const b = luminance(typeof background === 'string' ? channels(background) : background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

describe('登录主题与对比度', () => {
  it.each(builtInLoginVisuals)('$id 的表单、输入和按钮在默认玻璃上有足够对比度', visual => {
    const t = visual.tokens
    // 浅色取纯黑、深色取纯白，覆盖任意照片裁切处可能遇到的最差背景。
    const backdrop = visual.mode === 'dark' ? 1 : 0
    const filtered = Math.min(1, Math.max(0, ((backdrop - 0.5) * t.glassContrast + 0.5) * t.glassBrightness))
    const transparency = t.glassTransparency / 100
    const glass = channels(t.glassTint).map(n => n * (1 - transparency) + filtered * transparency)
    for (const ink of [t.text, t.muted, t.error, t.accentHover]) {
      expect(contrast(ink, glass)).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.onAccent, t.accentHover)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.muted, t.field)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.error, t.errorSurface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.focus, t.field)).toBeGreaterThanOrEqual(3)
    expect(contrast(t.border, t.field)).toBeGreaterThanOrEqual(3)
  })

  it.each(builtInLoginVisuals)('$id 的 CSS、输入框、主按钮与语言菜单使用同组语义色', visual => {
    const style = loginThemeStyle(visual)
    const ui = loginThemeOverrides(visual)
    expect(style['--auth-mode']).toBe(visual.mode)
    expect(ui.Input.color).toBe(style['--auth-field'])
    expect(ui.Input.textColor).toBe(style['--auth-ink'])
    expect(ui.Input.placeholderColor).toBe(style['--auth-muted'])
    expect(ui.Input.border).toBe('1px solid ' + style['--auth-line'])
    expect(ui.Input.borderFocus).toBe('1px solid ' + style['--auth-focus'])
    expect(ui.Button.colorPrimary).toBe(style['--auth-accent'])
    expect(ui.Button.textColorPrimary).toBe(style['--auth-on-accent'])
    expect(ui.common.errorColor).toBe(style['--auth-error'])
    expect(ui.Select.peers.InternalSelection.color).toBe(style['--auth-field'])
    expect(ui.Select.peers.InternalSelectMenu.color).toBe(style['--auth-surface'])
    expect(style['--auth-fill']).toBe((100 - visual.tokens.glassTransparency) + '%')
  })

  it('卡片根据主题值合成玻璃，输入框使用组件库公开主题接口', async () => {
    const css = await readFile(new URL('./login.css', import.meta.url), 'utf8')
    expect(css).toContain('var(--auth-glass-tint) var(--auth-fill)')
    expect(css).toContain('blur(var(--auth-glass-blur)) contrast(var(--auth-glass-contrast)) brightness(var(--auth-glass-light))')
    expect(css).not.toContain('--n-placeholder-color:')
  })
})
