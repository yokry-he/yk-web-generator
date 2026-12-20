import { replaceField } from './inspector'
import type { DesignNode, DesignPage, Device, GridTrack, NodeStyle } from './model'

export const spacingParts = {
  padding: [
    { key: 'paddingTop', short: '上' },
    { key: 'paddingRight', short: '右' },
    { key: 'paddingBottom', short: '下' },
    { key: 'paddingLeft', short: '左' },
  ],
  gap: [
    { key: 'columnGap', short: '水平' },
    { key: 'rowGap', short: '垂直' },
  ],
} as const

export type Spacing = keyof typeof spacingParts
export type SpacingEdge = (typeof spacingParts)[Spacing][number]['key']
export const sizeAxes = [
  { mode: 'widthMode', pixels: 'widthPx', label: '宽度', fallback: 'percent', caption: '百分比' },
  { mode: 'heightMode', pixels: 'heightPx', label: '高度', fallback: 'auto', caption: '自动' },
] as const
export type SizeAxis = (typeof sizeAxes)[number]
export const sizeOptions = [
  { value: 'fixed', label: '固定像素' },
  { value: 'hug', label: '适应内容' },
  { value: 'fill', label: '填充' },
]
export const marginEdges = [
  { key: 'marginTop', short: '上' },
  { key: 'marginRight', short: '右' },
  { key: 'marginBottom', short: '下' },
  { key: 'marginLeft', short: '左' },
] as const
export type PlacementNumber = 'freeX' | 'freeY' | 'columnSpan' | 'rowSpan' | 'stickyTop'
  | GridTrack | (typeof marginEdges)[number]['key']
export type PlacementField = 'freeLayout' | PlacementNumber | SizeAxis['mode' | 'pixels']
// InspectorPanel 用此集合把布局专用控件排除在通用字段之外。
export type SpacingPart = SpacingEdge | PlacementField

export interface LayoutContext {
  node: DesignNode
  device: Device
  page: DesignPage
  container: boolean
}

// 联动写入一次历史。桌面或实例源已有分项时，单改简写无法覆盖继承的分项；
// 其他分项不固化到当前端，恢复时一并移除本组覆盖。
export function replaceSpacing(
  local: NodeStyle | undefined,
  inherited: NodeStyle | undefined,
  field: Spacing,
  value: number | undefined,
): NodeStyle | undefined {
  const next = replaceField(local, field, value)
  let changed = local?.[field] !== value
  for (const { key } of spacingParts[field]) {
    if (value !== undefined && inherited?.[key] !== undefined) next[key] = value
    else delete next[key]
    if (next[key] !== local?.[key]) changed = true
  }
  return changed ? next : undefined
}
