// 工作台外观与作品的设计令牌相互独立。这里的颜色不写入项目和导出文件。
export const swatches = {
  'obsidian-violet': ['#6941ff', '#06b6d4', '#8b74ff', '#22d3ee'],
  'sky-mint': ['#0d9488', '#0284c7', '#2dd4bf', '#38bdf8'],
  'morning-azure': ['#2563eb', '#10b981', '#60a5fa', '#34d399'],
  'sakura-mist': ['#e11d74', '#8b5cf6', '#f472b6', '#a78bfa'],
  'oat-paper': ['#b45309', '#0d9488', '#f59e0b', '#2dd4bf'],
  'lilac-cloud': ['#8b5cf6', '#06b6d4', '#c084fc', '#22d3ee'],
  'matcha-sage': ['#16a34a', '#d97706', '#4ade80', '#fbbf24'],
  'peach-apricot': ['#ef461b', '#fb923c', '#fb923c', '#fdbb83'],
  'glacier-silver': ['#475569', '#0284c7', '#cbd5e1', '#38bdf8'],
  'indigo-breeze': ['#4f46e5', '#10b981', '#818cf8', '#34d399'],
} as const
export type Palette = keyof typeof swatches
const legacy = {
  paper: 'morning-azure',
  coral: 'peach-apricot',
  mint: 'sky-mint',
  ink: 'morning-azure',
} as const
export const choices = {
  layout: ['sidebar', 'top', 'rail'],
  width: ['centered', 'fluid'],
  mode: ['light', 'dark', 'system'],
  visualStyle: ['minimal', 'vibrant', 'wallpaper'],
  radius: ['sharp', 'balanced', 'soft'],
  density: ['compact', 'comfortable', 'spacious'],
  motion: ['spring', 'subtle', 'reduce'],
  surface: ['flat', 'elevated', 'glass'],
  fontScale: ['sm', 'md', 'lg'],
  lang: ['zh-CN', 'en', 'ja'],
  wallpaperMode: ['full', 'hero'],
  wallpaperId: ['ink', 'forest', 'paper', 'midnight'],
} as const
export const fontSizes = { sm: 92, md: 100, lg: 108 }
export const radii = { sharp: 4, balanced: 10, soft: 16 }
export type ColorPair = { primary: string; secondary: string }
export type Look = {
  [K in keyof typeof choices]: (typeof choices)[K][number]
} & {
  style: Palette | keyof typeof legacy
  wallpaperCustom: string
  wallpaperBlur: number
  wallpaperScrim: number
  wallpaperGlass: number
  wallpaperExtracted: ColorPair | null
}
export const defaults: Readonly<Look> = Object.freeze({
  style: 'peach-apricot',
  layout: 'top',
  width: 'fluid',
  mode: 'light',
  lang: 'zh-CN',
  visualStyle: 'vibrant',
  radius: 'balanced',
  density: 'comfortable',
  motion: 'spring',
  surface: 'elevated',
  fontScale: 'md',
  wallpaperMode: 'full',
  wallpaperId: 'ink',
  wallpaperCustom: '',
  wallpaperBlur: 14,
  wallpaperScrim: 65,
  wallpaperGlass: 78,
  wallpaperExtracted: null,
})

export function paletteId(style: string): Palette {
  if (Object.hasOwn(swatches, style)) return style as Palette
  if (Object.hasOwn(legacy, style)) return legacy[style as keyof typeof legacy]
  return 'peach-apricot'
}

function percent(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.round(value)))
    : fallback
}

// 壁纸链接只进入图片加载器，CSS 序列化时使用 URL 对象规范化后的结果。
export function safeImage(value: unknown): string {
  if (typeof value !== 'string' || value.length > 3_000_000) return ''
  if (/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(value)) return value
  if (!/^https?:\/\//i.test(value)) return ''
  try {
    const url = new URL(value)
    return url.username || url.password ? '' : url.href
  } catch {
    return ''
  }
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value)
}

export function normalizeLook(raw: unknown): Look {
  const look = { ...defaults }
  if (!raw || typeof raw !== 'object') return look
  const item = raw as Record<string, unknown>
  // 旧版将未主动调整过的默认值一并持久化。仅整组旧默认值迁移为新首页。
  if (
    item.style === 'paper' &&
    item.layout === 'sidebar' &&
    item.density === 'comfortable' &&
    item.motion === 'auto' &&
    !('mode' in item)
  )
    return look
  for (const key of Object.keys(choices) as (keyof typeof choices)[]) {
    if (choices[key].some((value) => value === item[key])) Object.assign(look, { [key]: item[key] })
  }
  if (typeof item.style === 'string') look.style = paletteId(item.style)
  if (item.style === 'ink') look.mode = 'dark'
  look.wallpaperCustom = safeImage(item.wallpaperCustom)
  look.wallpaperBlur = percent(item.wallpaperBlur, defaults.wallpaperBlur, 0, 24)
  look.wallpaperScrim = percent(item.wallpaperScrim, defaults.wallpaperScrim, 10, 85)
  look.wallpaperGlass = percent(item.wallpaperGlass, defaults.wallpaperGlass, 50, 95)
  const pair = item.wallpaperExtracted as Partial<ColorPair> | null
  if (isColor(pair?.primary) && isColor(pair?.secondary)) {
    look.wallpaperExtracted = { primary: pair.primary, secondary: pair.secondary }
  }
  return look
}

export function isDark(look: Look): boolean {
  return (
    look.mode === 'dark' ||
    (look.mode === 'system' && !!globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches)
  )
}

// 复用前端自带的本地品牌图；存储选项标识，不重复保存图片内容。
export function wallpaperUrl(look: Look) {
  return look.wallpaperCustom || '/auth-brand/v1/login-' + look.wallpaperId + '-1536.webp'
}

export function hex(channels: number[]) {
  return '#' + channels.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')
}

function mix(a: string, b: string, amount: number) {
  return hex(
    [1, 3, 5].map(
      (i) => parseInt(a.slice(i, i + 2), 16) * (1 - amount) + parseInt(b.slice(i, i + 2), 16) * amount,
    ),
  )
}

// 浅色主题配白字、暗色主题配深色字，允许用户选取接近黑白的壁纸颜色。
function readable(color: string, dark: boolean) {
  let result = color
  for (let attempt = 0; attempt < 16; attempt++) {
    const luminance = [1, 3, 5].reduce((total, i, n) => {
      const v = parseInt(result.slice(i, i + 2), 16) / 255
      return total + [0.2126, 0.7152, 0.0722][n] * (v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    }, 0)
    if (dark ? luminance >= 0.31 : luminance <= 0.17) break
    result = mix(result, dark ? '#ffffff' : '#000000', 0.07)
  }
  return result
}

export function applyLook(look: Look, reduced: boolean, dark = isDark(look)) {
  const root = document.documentElement
  const id = paletteId(look.style)
  const colors = swatches[id]
  const wallpaper = look.visualStyle === 'wallpaper'
  const extracted = wallpaper ? look.wallpaperExtracted : null
  const primary = extracted?.primary ?? colors[dark ? 2 : 0]
  const secondary = extracted?.secondary ?? colors[dark ? 3 : 1]
  const accent = readable(primary, dark)
  const glass = look.surface === 'glass' || (wallpaper && look.wallpaperMode === 'full')
  const surface = dark ? '#151b29' : '#ffffff'
  const ink = dark ? '#f5f7ff' : '#17191f'
  const subtle = dark ? '#232a39' : '#f5f6f8'
  const density = look.density === 'spacious' ? 1 : look.density === 'compact' ? -1 : 0
  const canvas = dark ? '#0b0f1a' : look.visualStyle === 'minimal' ? '#f7f8fa' : mix(surface, primary, 0.016)
  root.lang = look.lang
  Object.assign(root.dataset, {
    theme: dark ? 'ink' : 'paper',
    mode: look.mode,
    palette: id,
    lang: look.lang,
    layout: look.layout === 'top' ? 'topnav' : look.layout,
    visualStyle: look.visualStyle,
    wallpaperMode: look.wallpaperMode,
    width: look.width,
    radius: look.radius,
    density: look.density,
    fontScale: look.fontScale,
    surface: look.surface,
    motion: reduced ? 'reduce' : look.motion,
  })
  root.style.colorScheme = dark ? 'dark' : 'light'
  root.style.fontSize = (fontSizes[look.fontScale] * 14) / 16 + '%'
  const tokens = {
    primary,
    secondary,
    accent,
    'accent-hover': mix(accent, dark ? '#ffffff' : '#000000', 0.12),
    surface,
    subtle,
    canvas,
    side: look.visualStyle === 'minimal' ? surface : mix(surface, primary, dark ? 0.035 : 0.022),
    ink,
    // 提示框与菜单共享主题色。正文混入高对比度墨色，避免壁纸取色过浅或过暗。
    'tooltip-surface': mix(surface, accent, dark ? 0.18 : 0.115),
    'tooltip-text': mix(ink, accent, 0.56),
    'menu-surface': mix(surface, accent, dark ? 0.07 : 0.035),
    body: dark ? '#dce2f0' : '#343a46',
    muted: dark ? '#b6bfd2' : '#545e71',
    hint: dark ? '#a5b3cd' : '#616b7d',
    line: dark ? '#343d52' : '#e6e6e9',
    radius: radii[look.radius] + 'px',
    gap: 22 + density * 6 + 'px',
    space: 'clamp(' + (24 + density * 4) + 'px, 3%, ' + (64 + density * 12) + 'px)',
    shadow: look.surface === 'flat' ? '0 0 0 transparent' : '0 4px 16px #1420430c, 0 1px 2px #14204308',
    wallpaper: wallpaper ? 'url(' + JSON.stringify(wallpaperUrl(look)) + ')' : 'none',
    'wallpaper-blur': look.wallpaperBlur + 'px',
    'wallpaper-scrim': String(look.wallpaperScrim / 100),
    'panel-surface': glass
      ? 'color-mix(in srgb, var(--surface) ' + look.wallpaperGlass + '%, transparent)'
      : surface,
    'panel-filter': glass ? 'blur(16px) saturate(130%)' : 'none',
  }
  for (const [name, value] of Object.entries(tokens)) root.style.setProperty('--' + name, value)
}
