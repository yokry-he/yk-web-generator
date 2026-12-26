import {
  activeAppearance, appearanceChoices, appearanceNumbers, corners, filterFields, gradientFields,
  maskFields, typography, overlayFields, type AppearancePanel,
} from './appearance'
import { spacingParts } from './layout'
import type { NodeStyle } from './model'

export interface InspectorItem {
  key: string
  label: string
  group: string
  panel?: string
  control?: string
  category?: string
  state?: string
}

const aliases: Record<string, string> = {
  text: '文案 内容 文本', href: '链接 跳转 url', steps: '事件 动作 flow', buttonMode: '禁用 切换',
  color: '文字颜色 字体颜色 字色 文本颜色', background: '背景颜色 填充 底色 backgroundColor',
  fontFamily: '字体系列 字体族', fontSize: '字体大小 文字大小', weight: '粗细 加粗 fontWeight',
  textAlign: '文本对齐 文字对齐 居中', letterSpacing: '字间距 字符间距',
  radius: '倒角 borderRadius', borderWidth: '描边 粗细', borderColor: '边框颜色 描边颜色',
  opacity: '透明度 透明 不透明', blur: '毛玻璃 backdropFilter', shadow: '投影 boxShadow',
  gradientEnd: '渐变色 渐变颜色', gradientAngle: '渐变方向', rotation: '旋转 rotate',
  padding: '内距 内间距', gap: '间隔 行间距 列间距', columns: '网格 栅格 布局',
  width: '宽 尺寸', minHeight: '高度 尺寸', zIndex: '层级 顺序', position: '位置 绝对 吸顶',
  x: '横坐标', y: '纵坐标', hidden: '显隐 可见性', shapeMask: '形状 裁剪', imageFit: '裁剪',
  imageFocusX: '取景 水平焦点 objectPositionX', imageFocusY: '取景 垂直焦点 objectPositionY',
  resizeAnchor: '变换锚点', overlayColor: '叠加背景色 蒙层色', motion: '动画 过渡 animation transition',
  name: '图层名称 前缀 rename', backgroundImage: '背景图片 素材', asset: '素材 换图',
}

function normalize(text: string) {
  return text.toLowerCase().replace(/[\s_-]+/g, '')
}

export function searchProperties(items: InspectorItem[], query: string) {
  const needle = normalize(query)
  if (!needle) return items
  const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean)
  // 同名字段和 CSS 名优先于别名和分组；同分保留属性栏的顺序。
  return items.flatMap((item) => {
    const names = [item.label, item.key].map(normalize)
    const words = (aliases[item.key] ?? '').split(' ').map(normalize)
    const context = [item.group, item.category, item.panel, item.control, item.state]
      .map((part) => normalize(part ?? ''))
    const path = normalize((item.category ?? item.group) + (item.panel ?? '') + item.label)
    const tokens = [...names, ...words, ...context, path, normalize(item.group + item.label)]
    const rank = names.includes(needle) ? 0 : words.includes(needle) ? 1
      : names.some((name) => name.includes(needle)) ? 2
      : words.some((word) => word.includes(needle)) ? 3
      : tokens.some((word) => word.includes(needle)) ? 4
      : terms.length > 1 && terms.every((term) => tokens.some((word) => word.includes(term))) ? 5 : -1
    return rank === -1 ? [] : [{ item, rank }]
  }).sort((a, b) => a.rank - b.rank).map(({ item }) => item)
}

const details = {
  type: ['排版细节', typography],
  corners: ['独立圆角', corners],
  gradient: ['渐变细节', gradientFields],
  overlay: ['叠加背景', overlayFields],
  blend: ['蒙版与混合', maskFields],
  filters: ['图层滤镜', filterFields],
} as const
const detailLabels: Partial<Record<keyof NodeStyle, { label: string }>> = {
  ...appearanceChoices, ...appearanceNumbers,
  gradientStart: { label: '渐变起色' }, gradientMiddle: { label: '渐变中间色' },
  overlayColor: { label: '叠加色' }, overlayEnd: { label: '叠加终色' },
}

export function detailItems(group: string, panel: AppearancePanel, style: NodeStyle): InspectorItem[] {
  if (panel === 'borders' || panel === 'shadows') {
    const label = panel === 'borders' ? '独立边框' : '多层阴影'
    return [{ key: panel, group, label }]
  }
  const [title, keys] = details[panel]
  return keys.flatMap((key) => {
    const label = detailLabels[key]?.label
    return label && activeAppearance(key, style) ? [{ key, label, group, panel: title }] : []
  })
}

// 只在当前属性组按公开的可访问名称定位，避开同名的预览、重置按钮与滑块。
export function focusProperty(scope: HTMLElement, item: InspectorItem) {
  const label = item.control ?? item.label
  const names = [label + '十六进制值', label]
  if (item.key === 'gap' || item.key === 'padding') {
    for (const part of spacingParts[item.key]) names.push(part.short + label)
  }
  const controls = Array.from(scope.querySelectorAll<HTMLElement>('[aria-label]'))
  for (const name of names) {
    const control = controls.find((el) => el.getAttribute('aria-label') === name)
    if (!control) continue
    const target = control.matches('input, textarea, button, [tabindex="0"]') ? control
      : control.querySelector<HTMLElement>('input:checked, [role="radio"][aria-checked="true"]')
        ?? control.querySelector<HTMLElement>('[tabindex="0"], input[type="radio"]')
    if (!target) continue
    target.focus({ preventScroll: true })
    if (document.activeElement !== target) continue
    target.scrollIntoView({ block: 'center', inline: 'nearest' })
    return true
  }
  return false
}
