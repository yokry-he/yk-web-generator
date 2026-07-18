// @vitest-environment node
import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'vitest'

function luminance(hex: string) {
  const [red, green, blue] = hex.match(/[a-f\d]{2}/gi)!.map((channel) => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrast(first: string, second: string) {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

describe('login form contrast', () => {
  it('keeps input placeholder copy above WCAG AA contrast', async () => {
    const css = await readFile(new URL('./login.css', import.meta.url), 'utf8')
    const placeholder = /--n-placeholder-color:\s*(#[a-f\d]{6})/i.exec(css)?.[1]
    expect(placeholder).toBeDefined()
    expect(contrast(placeholder!, '#ffffff')).toBeGreaterThanOrEqual(4.5)
  })

  it.each([
    ['recovery note', '.auth-password-form__recovery-note', '#f8fcfa', 11],
    ['OAuth provider status', '.auth-oauth__status', '#f8fcfa', 11],
    ['legal copy', '.auth-login__legal', '#f8fcfa', 11],
  ])('keeps the actual %s foreground/background/font combination above WCAG AA', async (_name, selector, background, fontSize) => {
    const css = await readFile(new URL('./login.css', import.meta.url), 'utf8')
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rule = new RegExp(`${escaped}\\s*\\{([^}]+)\\}`, 'i').exec(css)?.[1]
    expect(rule).toBeDefined()
    const foreground = /color:\s*(#[a-f\d]{6})/i.exec(rule!)?.[1]
    const actualFontSize = /font-size:\s*(\d+)px/i.exec(rule!)?.[1]
    expect(Number(actualFontSize)).toBe(fontSize)
    expect(contrast(foreground!, background)).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps responsive visual columns aligned with picture sizes', async () => {
    const css = await readFile(new URL('./login.css', import.meta.url), 'utf8')
    expect(css).toContain('grid-template-columns: minmax(430px, 46%) minmax(0, 54%);')
    expect(css).toContain('@media (max-width: 1099px)')
    expect(css).toContain('grid-template-columns: minmax(370px, 48%) minmax(0, 52%);')
    expect(css).toContain('@media (max-width: 899px)')
  })
})
