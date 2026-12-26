function palette(id: string, name: string, group: string, accent: string, paper: string, ink: string, night?: string) {
  return { id, name, group, accent, paper, ink, night }
}

const catalog = [
  palette('mint', '薄荷清晨', '自然', '#10b981', '#f0fdf9', '#122f29'),
  palette('celadon', '青瓷', '自然', '#0d9488', '#f2faf9', '#123032'),
  palette('sage', '鼠尾草', '自然', '#658573', '#f5f8f5', '#1c2d23'),
  palette('sky', '晴空', '自然', '#0284c7', '#f0f9ff', '#102b40'),
  palette('olive', '橄榄花园', '自然', '#759447', '#f7faf2', '#222e1b'),
  palette('seaSalt', '海盐', '自然', '#399ba5', '#f1fafb', '#1b3238'),

  palette('minimal', '极简白', '商务', '#18181b', '#fafafa', '#18181b'),
  palette('cobalt', '科技蓝', '商务', '#2563eb', '#f5f8fc', '#16233b'),
  palette('glacier', '冰川蓝', '商务', '#4472c4', '#f3f6fb', '#1e2c42'),
  palette('indigo', '靛青', '商务', '#4f46e5', '#f6f6fc', '#22213e'),
  palette('silver', '银灰', '商务', '#526175', '#f5f6f8', '#252e39'),
  palette('peacock', '孔雀蓝', '商务', '#087e8b', '#f3f9fa', '#142e35'),

  palette('sakura', '樱花', '柔彩', '#db7093', '#fff5f8', '#39202d'),
  palette('peach', '蜜桃', '柔彩', '#eb8066', '#fff6f2', '#39251f'),
  palette('lavender', '薰衣草', '柔彩', '#8b72c5', '#f8f6fe', '#2b233e'),
  palette('apricot', '奶油杏', '柔彩', '#c58a43', '#fffaf1', '#362819'),
  palette('lemon', '柠檬苏打', '柔彩', '#a3b936', '#fafcec', '#2b3019'),
  palette('macaron', '马卡龙', '柔彩', '#6988e8', '#f8faff', '#202c46'),

  palette('midnight', '午夜黑', '夜色', '#e4e4e7', '#fafafa', '#19191d', '#09090b'),
  palette('deepSea', '深海蓝', '夜色', '#60a5fa', '#eff6ff', '#1c2941', '#101827'),
  palette('forest', '暗夜森林', '夜色', '#34d399', '#ecfdf5', '#1b3029', '#101d19'),
  palette('nebula', '星云紫', '夜色', '#a78bfa', '#f5f3ff', '#2a253e', '#191624'),
  palette('obsidian', '黑曜石', '夜色', '#94a3b8', '#f8fafc', '#26262b', '#18181b'),
  palette('amber', '琥珀夜', '夜色', '#fbbf24', '#fffbeb', '#362c21', '#211d18'),
]

// 分组只决定初始模式，切换明暗时仍保留同一套主题基色。
export const palettes = catalog.map(({ id, name, group, accent }) => ({
  id, name, group, accent, dark: group === '夜色',
}))

const white = '#ffffff'
const black = '#000000'

function rgb(color: string): [number, number, number] {
  const value = Number.parseInt(color.slice(1), 16)
  return [value >> 16, (value >> 8) & 255, value & 255]
}

function mix(from: string, to: string, fraction: number): string {
  const end = rgb(to)
  return '#' + rgb(from).map((channel, i) =>
    Math.round(channel * (1 - fraction) + end[i] * fraction).toString(16).padStart(2, '0'),
  ).join('')
}

function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((channel) => {
    const v = channel / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function readable(color: string, background: string, target: string): string {
  const bg = luminance(background) + 0.05
  // 每次向黑或白混合 1%，以取整后的实际显示色判断是否达标。
  for (let step = 0; step <= 100; step++) {
    const candidate = mix(color, target, step / 100)
    const fg = luminance(candidate) + 0.05
    if (Math.max(fg, bg) / Math.min(fg, bg) >= 4.5) return candidate
  }
  return target
}

export function resolvePalette(id: string, dark: boolean, accent?: string) {
  const preset = catalog.find((item) => item.id === id)
  if (!preset) throw new RangeError('未知的工作台主题')
  if (typeof dark !== 'boolean') throw new TypeError('深色模式必须是布尔值')
  if (accent !== undefined && (typeof accent !== 'string' || !/^#[0-9a-f]{6}$/i.test(accent))) {
    throw new TypeError('主色必须是 #rrggbb 格式的颜色')
  }

  const { paper, ink, night } = preset
  const bg = dark ? (night ?? mix(ink, black, 0.44)) : paper
  const surface = dark ? ink : mix(white, paper, 0.18)
  const text = dark ? paper : ink
  const target = dark ? white : black
  const on = dark ? black : white

  // 品牌色保持原值，交互主色依次适配页面、控件表面和浅染底色。
  const initial = readable(readable(accent ?? preset.accent, bg, target), surface, target)
  const soft = mix(surface, initial, 0.08)
  const primary = readable(initial, soft, target)
  const muted = readable(readable(mix(text, bg, 0.32), surface, target), bg, target)
  return { bg, surface, text, muted, primary, on, line: mix(surface, text, 0.17) }
}
