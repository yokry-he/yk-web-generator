import type { CSSProperties } from 'vue'
import { isHexColor } from './appearance'
import type { BorderLine, NodeStyle } from './model'

export const edges = [
  { name: '上边框', width: 'borderTopWidth', color: 'borderTopColor', line: 'borderTopStyle' },
  { name: '右边框', width: 'borderRightWidth', color: 'borderRightColor', line: 'borderRightStyle' },
  { name: '下边框', width: 'borderBottomWidth', color: 'borderBottomColor', line: 'borderBottomStyle' },
  { name: '左边框', width: 'borderLeftWidth', color: 'borderLeftColor', line: 'borderLeftStyle' },
] as const
export const borderFields = edges.flatMap(({ width, color, line }) => [width, color, line])
export type BorderField = typeof borderFields[number]
export const lineNames = { solid: '实线', dashed: '虚线', dotted: '点线', double: '双线' } as const

export function validLine(value: unknown): value is BorderLine {
  return typeof value === 'string' && Object.hasOwn(lineNames, value)
}

export function borderDefault(key: keyof NodeStyle, style: NodeStyle) {
  for (const edge of edges) {
    if (key === edge.width) return style.borderWidth ?? 0
    if (key === edge.color) return style.borderColor
    if (key === edge.line) return 'solid'
  }
}

function validWidth(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 12
}

// 固定按上右下左输出三组简写，避免切换端时长短属性互相清除。
export function applyBorders(css: CSSProperties, style: NodeStyle, button: boolean) {
  if (!borderFields.some((field) => style[field] !== undefined)) return
  const base = validWidth(style.borderWidth) ? style.borderWidth : 0
  const color = isHexColor(style.borderColor) ? style.borderColor : 'currentColor'
  const widths = edges.map(({ width }) => validWidth(style[width]) ? style[width] : base)
  css.borderWidth = widths.map((n) => n + 'px').join(' ')
  css.borderColor = edges.map((edge) => isHexColor(style[edge.color]) ? style[edge.color] : color).join(' ')
  css.borderStyle = edges.map(({ line }) => validLine(style[line]) ? style[line] : 'solid').join(' ')
  // 按钮交互层的原点在内边距外沿；非对称边框不能用等量居中外扩。
  if (button) css['--yk-hit-offsets'] = widths.map((n) => -n + 'px').join(' ')
}
