import { replaceField } from './inspector'
import type { NodeStyle } from './model'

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
export type SpacingPart = (typeof spacingParts)[Spacing][number]['key']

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
