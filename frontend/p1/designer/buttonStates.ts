import type { CSSProperties } from 'vue'
import { normalizeColor } from './inspector'
import type { NodeStyle } from './model'

export type ButtonMode = NonNullable<NodeStyle['buttonMode']>
export const buttonStates = {
  hover: { label: '悬停', color: 'hoverColor', background: 'hoverBackground' },
  selected: { label: '选中', color: 'selectedColor', background: 'selectedBackground' },
  disabled: { label: '禁用', color: 'disabledColor', background: 'disabledBackground' },
} as const
export type ButtonState = keyof typeof buttonStates
export type ButtonColorField = (typeof buttonStates)[ButtonState]['color' | 'background']

// 试色和作品共用同一组增量。只改文字时保留渐变，显式状态背景则盖住渐变。
export function statePaint(style: NodeStyle, state: ButtonState): CSSProperties {
  const fields = buttonStates[state]
  const color = normalizeColor(style[fields.color] ?? null)
  const background = normalizeColor(style[fields.background] ?? null)
  const paint: CSSProperties = {}
  if (color) paint.color = color
  if (background) {
    paint.backgroundColor = background
    paint.backgroundImage = 'none'
  }
  return paint
}

// 仅配置了悬停色时将基础色移入变量，让 CSS 同时处理指针和键盘焦点。
export function buttonStyle(base: CSSProperties, style: NodeStyle, state: ButtonState): CSSProperties {
  const paint = statePaint(style, state)
  if (state !== 'hover') return { ...base, ...paint }
  if (!paint.color && !paint.backgroundColor) return base
  const { color, backgroundColor, backgroundImage, ...layout } = base
  return {
    ...layout,
    '--yk-button-ink': color,
    '--yk-button-bg': backgroundColor,
    '--yk-button-image': backgroundImage ?? 'none',
    '--yk-button-hover-ink': paint.color ?? color,
    '--yk-button-hover-bg': paint.backgroundColor ?? backgroundColor,
    '--yk-button-hover-image': paint.backgroundImage ?? backgroundImage ?? 'none',
  }
}
