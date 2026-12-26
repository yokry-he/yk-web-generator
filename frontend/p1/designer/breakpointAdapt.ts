import { autoStack, protectedLayout } from './autoLayout'
import { styleBatch, type BreakpointLink } from './breakpointLink'
import type { PreviewWidths } from './breakpointPreview'
import type { DesignNode, Device, NodeStyle } from './model'

export const smallDevices = ['mobile', 'tablet'] as const
type SmallDevice = typeof smallDevices[number]
type Field = 'padding' | 'gap' | 'columns' | 'fontSize' | 'paddingLeft' | 'paddingRight' | 'paddingTop'
  | 'paddingBottom' | 'rowGap' | 'columnGap'

export interface Adaptation {
  key: string
  node: DesignNode
  device: SmallDevice
  field: Field
  before: number
  after: number
  reason: string
}

// 预览宽度是可用宽度的上限，不是实测容器宽度。只收紧已有样式，不扩大字号或列数。
function propose(node: DesignNode, field: keyof NodeStyle, style: NodeStyle, device: SmallDevice,
  width: number, stackAt?: number) {
  const even = (ratio: number, min: number, max: number) =>
    Math.max(min, Math.min(max, Math.round(width * ratio / 2) * 2))
  if (field === 'fontSize' && node.kind === 'heading')
    return { field, after: even(0.08, 26, 48), reason: '缩小大标题，减少换行' } as const
  if (node.kind !== 'section') return
  if (field === 'padding')
    return { field, after: even(0.05, 16, 32), reason: '缩小四边留白' } as const
  // 总值与分项并存通常是有意的局部例外，避免改写这种组合。
  if (style.padding === undefined && (field === 'paddingLeft' || field === 'paddingRight' ||
    field === 'paddingTop' || field === 'paddingBottom'))
    return { field, after: even(0.05, 16, 32), reason: '按预览宽度收紧单边留白' } as const
  if (node.children.length < 2) return
  if (field === 'gap')
    return { field, after: even(0.04, 12, 24), reason: '收紧同级间距' } as const
  if (style.gap === undefined && (field === 'rowGap' || field === 'columnGap'))
    return { field, after: even(0.04, 12, 24), reason: '按预览宽度收紧分项间距' } as const
  if (field !== 'columns' || node.children.some(child => protectedLayout(child, device))) return
  const content = width - (style.paddingLeft ?? style.padding ?? 0) - (style.paddingRight ?? style.padding ?? 0)
  if (autoStack(style, content, stackAt)) return
  const gap = style.columnGap ?? style.gap ?? 0
  const minimum = node.children.every(child => child.kind === 'image') ? 144 : 208
  const after = Math.max(1, Math.floor((content + gap) / (minimum + gap)))
  return { field, after, reason: '每列按 ' + minimum + ' px 估算' } as const
}

export function adaptations(link: BreakpointLink, widths: PreviewWidths, stackAt?: number) {
  const items: Adaptation[] = []
  if (link.issue) return items
  for (const device of smallDevices) {
    for (const { node, field, cells } of link.adaptable) {
      const { value, override, style } = cells[device]
      // 同值覆盖也代表用户明确指定的端侧值，不自动解除或替换。
      if (override || typeof value !== 'number') continue
      const next = propose(node, field, style, device, widths[device], stackAt)
      if (next && next.after < value) {
        items.push({ ...next, key: device + ':' + field + ':' + node.id, node, device, before: value })
      }
    }
  }
  return items
}

export function adaptationCommand(items: Adaptation[], targets: Device[], selected: string[]) {
  const keys = new Set(selected)
  const batch = styleBatch()
  for (const { key, node, device, field, after } of items) {
    if (targets.includes(device) && keys.has(key)) batch.edit(node, device)[field] = after
  }
  return batch.command()
}
