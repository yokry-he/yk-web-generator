import type { ObjectDirective } from 'vue'
import type { DesignNode, DesignPage, NodeStyle } from './model'

const side = { min: 0, max: 160, step: 1, unit: 'px' } as const
const axis = { min: 0, max: 120, step: 1, unit: 'px' } as const

export const ranges = {
  width: { min: 1, max: 100, step: 1, unit: '%' },
  maxWidth: { min: 0, max: 2560, step: 1, unit: 'px' },
  minHeight: { min: 0, max: 1600, step: 1, unit: 'px' },
  grow: { min: 0, max: 10, step: 1, unit: '' },
  zIndex: { min: 0, max: 99, step: 1, unit: '' },
  gap: { min: 0, max: 200, step: 1, unit: 'px' },
  columnGap: axis,
  rowGap: axis,
  padding: { min: 0, max: 200, step: 1, unit: 'px' },
  paddingTop: side,
  paddingRight: side,
  paddingBottom: side,
  paddingLeft: side,
  radius: { min: 0, max: 200, step: 1, unit: 'px' },
  borderWidth: { min: 0, max: 12, step: 1, unit: 'px' },
  fontSize: { min: 10, max: 128, step: 1, unit: 'px' },
  x: { min: 0, max: 100, step: 0.1, unit: '%' },
  y: { min: 0, max: 3200, step: 0.5, unit: 'px' },
  opacity: { min: 0, max: 100, step: 0.1, unit: '%' },
  lineHeight: { min: 1, max: 3, step: 0.01, unit: '倍' },
  gradientAngle: { min: 0, max: 360, step: 0.5, unit: '°' },
  blur: { min: 0, max: 32, step: 0.1, unit: 'px' },
} as const

export type NumericField = keyof typeof ranges

// NSlider 将透传属性留在外层。按语义角色关联接收方向键的滑块，不依赖内部样式类。
export const vSliderLabel: ObjectDirective<HTMLElement, string> = {
  mounted(root, { value }) {
    root.querySelector('[role="slider"]')?.setAttribute('aria-labelledby', value)
  },
}

export function isNumericField(field: keyof NodeStyle): field is NumericField {
  return Object.hasOwn(ranges, field)
}

// 小数步长用于拖动和方向键，手动输入不必是步长的整数倍。
export function clampNumber(field: NumericField, value: number) {
  const { min, max, step } = ranges[field]
  return Math.max(min, Math.min(max, step === 1 ? Math.round(value) : value))
}

export function normalizeColor(value: string | null) {
  return value && /^#[a-f\d]{6}$/i.test(value) ? value.toLowerCase() : null
}

export const columnOptions = Array.from({ length: 7 }, (_, value) => ({
  value,
  label: value === 0 ? '弹性布局' : value + ' 列等分',
}))
export const shadowOptions = [
  { value: 'none', label: '无阴影' },
  { value: 'sm', label: '轻微' },
  { value: 'md', label: '中等' },
] satisfies { value: NonNullable<NodeStyle['shadow']>; label: string }[]
export const positionOptions = [
  { value: 'flow', label: '跟随布局' },
  { value: 'absolute', label: '绝对定位' },
  { value: 'sticky', label: '滚动吸顶' },
] satisfies { value: NonNullable<NodeStyle['position']>; label: string }[]
export const selfOptions = [
  { value: 'auto', label: '跟随父级' },
  { value: 'start', label: '起点' },
  { value: 'center', label: '居中' },
  { value: 'end', label: '终点' },
  { value: 'stretch', label: '拉伸' },
] satisfies { value: NonNullable<NodeStyle['self']>; label: string }[]
export const weights = [400, 500, 600, 700].map((value, index) => ({
  value,
  label: ['常规', '中等', '半粗', '粗体'][index] + ' · ' + value,
}))
export const fontOptions = [
  { value: 'sans', label: '无衬线' },
  { value: 'serif', label: '衬线' },
  { value: 'mono', label: '等宽' },
  { value: 'kai', label: '楷体' },
  { value: 'fangsong', label: '仿宋' },
] satisfies { value: NonNullable<NodeStyle['fontFamily']>; label: string }[]
export const hoverOptions = [
  { value: 'none', label: '无效果' },
  { value: 'lift', label: '上浮' },
  { value: 'grow', label: '放大' },
  { value: 'dim', label: '变暗' },
] satisfies { value: NonNullable<NodeStyle['hover']>; label: string }[]

// 同名容器用图层位置区分；位置只用于展示，重排后动作仍绑定原 ID。
export function containerOptions(page: DesignPage) {
  const options: { value: string; label: string }[] = []
  function visit(nodes: DesignNode[], prefix: string) {
    nodes.forEach((node, index) => {
      if (node.kind !== 'section') return
      const position = prefix + (index + 1)
      options.push({ value: node.id, label: position + ' · ' + (node.name?.trim() || node.text.trim() || '容器') })
      visit(node.children, position + '.')
    })
  }
  visit(page.nodes, '')
  return options
}

export { isHref as validHref } from './engine'

// 三端样式分别整体替换。只有删除键才恢复继承，不能丢弃 0 和显式关闭渐变的空字符串。
export function replaceField<K extends keyof NodeStyle>(
  source: NodeStyle | undefined,
  field: K,
  value: NodeStyle[K],
): NodeStyle {
  const next = { ...source }
  if (value === undefined) delete next[field]
  else next[field] = value
  return next
}
