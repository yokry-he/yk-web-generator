import { deviceStyle, fixedSize } from './canvasStyle'
import { gridTrackKeys, type Command, type DesignNode, type Device, type NodeStyle } from './model'

export type Density = 'compact' | 'regular' | 'loose'
export const layoutPresets = [
  { value: 'auto', label: '智能推荐' },
  { value: 'column', label: '纵向堆叠' },
  { value: 'wrap', label: '横向换行' },
  { value: 'grid', label: '自适应分栏' },
  { value: 'spacing', label: '仅调整间距' },
] as const
export type LayoutPreset = typeof layoutPresets[number]['value']
export interface LayoutMeasure {
  width: number
  stackAt?: number
  widths: ReadonlyMap<string, number>
  columnGap: number
  rowGap: number
}

export interface LayoutSuggestion {
  name: string
  reason: string
  before: string
  after: string
  command?: Extract<Command, { type: 'patch' }>
}

export function protectedLayout(node: DesignNode, device: Device): boolean {
  const style = deviceStyle(node, device)
  return !!(node.locked || node.hidden || node.reusable || node.kind === 'instance'
    || style.freeLayout || style.position === 'absolute')
}

// 锁定层即使没有样式补丁，也可能被祖先的重新分栏移动。
function fixedBranch(node: DesignNode, device: Device): boolean {
  return protectedLayout(node, device) || node.children.some((child) => fixedBranch(child, device))
}

// 预览副本没有 ResizeObserver，按 useContainerLayout 的内容宽度规则同步判断。
export function autoStack(style: NodeStyle, width: number, stackAt?: number) {
  return stackAt !== undefined && width <= stackAt && !style.freeLayout && style.widthMode !== 'hug'
    && (style.columns ? style.columns > 1 : style.direction === 'row')
}

function describe(style: NodeStyle, x: number, y: number) {
  if (style.columns) return `${style.columns} 列网格 · ${x === y ? x : x + ' × ' + y} px`
  if (style.direction !== 'row') return `纵向 · ${y} px`
  if (!style.wrap) return `横向 · ${x} px`
  return `横向换行 · ${x === y ? x : x + ' × ' + y} px`
}

function arrangement(node: DesignNode, device: Device, measure: LayoutMeasure, gap: number, preset: LayoutPreset): {
  delta: NodeStyle; reason: string
} {
  const style = deviceStyle(node, device)
  const children = node.children
  const delta: NodeStyle = {}
  if (preset === 'spacing') return { delta, reason: '沿用当前排列方式' }
  const styles = children.map((child) => deviceStyle(child, device))
  // 自定义轨道和跨格表示明确的版式意图，只协调间距。
  if (gridTrackKeys.some((key) => (style[key] ?? 1) !== 1)
    || styles.some((item) => (item.columnSpan ?? 1) > 1 || (item.rowSpan ?? 1) > 1)) {
    return { delta, reason: '保留列比例与跨格设置' }
  }

  const actions = preset === 'auto' && children.every((child) => child.kind === 'button'
    || (child.kind === 'text' && child.text.length <= 10)) && children.some((child) => child.kind === 'button')
  const cards = preset === 'auto' && children.every((child) => child.kind === 'section' || child.kind === 'image')
  const margins = (item: NodeStyle) => (item.marginLeft ?? 0) + (item.marginRight ?? 0)
  let reason = '按阅读顺序纵向排列'
  let columns = 0
  let wrap = false
  if (preset === 'wrap') {
    wrap = true
    reason = '横向排列，空间不足时换行'
  } else if (actions) {
    const required = children.reduce((sum, child, index) =>
      sum + (measure.widths.get(child.id) ?? 0) + margins(styles[index]), gap * (children.length - 1))
    wrap = required > measure.width || children.length > 2
    reason = required > measure.width ? '操作项超过可用宽度，分行展示' : '短文案与操作项适合横排'
  } else if (cards || preset === 'grid') {
    // 给图文卡片保留阅读宽度；固定像素和外边距会进一步减少可用列数。
    const minimum = Math.max(...styles.map((item, i) => margins(item) + (
      item.widthMode === 'fixed' ? item.widthPx ?? fixedSize.widthPx
        : children[i].kind === 'image' ? 144 : 208
    )))
    const fit = Math.min(6, children.length, Math.floor((measure.width + gap) / (minimum + gap)))
    if (fit > 1) columns = fit
    reason = columns ? `可用宽度容纳 ${columns} 列` : '单列可保留内容阅读宽度'
  }
  if ((style.columns ?? 0) !== columns) delta.columns = columns
  if (!columns) {
    const direction = actions || preset === 'wrap' ? 'row' : 'column'
    if ((style.direction ?? 'column') !== direction) delta.direction = direction
    if (!!style.wrap !== wrap) delta.wrap = wrap
  }
  // 不把当前宽度下无法生效的横排或多列写进文档，仍可调整原布局间距。
  if (autoStack({ ...style, ...delta }, measure.width, measure.stackAt)) {
    return { delta: {}, reason: '窄容器保持单列' }
  }
  return { delta, reason }
}

export function suggestLayout(node: DesignNode, device: Device, density: Density,
  measure: LayoutMeasure, preset: LayoutPreset = 'auto'): LayoutSuggestion | undefined {
  if (node.kind !== 'section' || node.children.length < 2 || fixedBranch(node, device)
    || !Number.isFinite(measure.width) || measure.width <= 0) return
  const style = deviceStyle(node, device)
  if (autoStack(style, measure.width, measure.stackAt)) return
  const { columnGap, rowGap } = measure
  const bound = node.tokenRefs?.some((ref) => ref.field === 'gap')
  const gap = { compact: 8, regular: 16, loose: 24 }[density]
  const { delta, reason } = arrangement(node, device, measure, bound ? columnGap : gap, preset)
  const next = { ...style, ...delta }
  const changeX = columnGap !== gap && (next.columns || next.direction === 'row')
  const changeY = rowGap !== gap && (next.columns || next.direction !== 'row' || next.wrap)
  if (!bound && (changeX || changeY)) {
    // 分轴模式不切回联动；继承来的分项也不能被简写覆盖。
    if (style.columnGap !== undefined || style.rowGap !== undefined) {
      if (changeX) delta.columnGap = gap
      if (changeY) delta.rowGap = gap
    } else delta.gap = gap
  }
  const key = device === 'desktop' ? 'style' : device
  return {
    name: node.name || node.text || '容器',
    reason: reason + (bound ? '，沿用间距令牌' : ''),
    before: describe(style, columnGap, rowGap),
    after: describe(next, bound ? columnGap : gap, bound ? rowGap : gap),
    command: Object.keys(delta).length
      ? { type: 'patch', id: node.id, patch: { [key]: { ...node[key], ...delta } } }
      : undefined,
  }
}
