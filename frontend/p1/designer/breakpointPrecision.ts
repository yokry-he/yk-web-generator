import { appearanceNumbers, corners } from './appearance'
import { breakpointLink, styleBatch, type BreakpointLink, type LinkField } from './breakpointLink'
import { devices } from './breakpointPreview'
import { ranges } from './inspector'
import type { DesignDoc, Device } from './model'

const limits = { ...ranges, ...appearanceNumbers }
const typeFields = ['fontSize', 'lineHeight', 'letterSpacing', 'wordSpacing'] as const
const gapFields = ['gap', 'rowGap', 'columnGap'] as const
const sides = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const
const appearance = ['radius', ...corners, 'borderWidth', 'opacity', 'blur', 'filterBlur', 'brightness', 'contrast'] as const
export type PrecisionField = typeof typeFields[number] | typeof gapFields[number] | typeof sides[number]
  | typeof appearance[number] | 'padding'
export type PrecisionEdits = Partial<Record<PrecisionField, Partial<Record<Device, number | 'inherit'>>>>

export function precisionLink(doc: DesignDoc, pageId: string, link: BreakpointLink) {
  const fields: PrecisionField[] = []
  if (link.nodes.every(node => ['heading', 'text', 'button', 'widget', 'form'].includes(node.kind)))
    fields.push(...typeFields)
  fields.push('padding')
  if (link.nodes.every(node => node.kind === 'section' || node.kind === 'form')) fields.push(...gapFields)
  fields.push(...sides, ...appearance)
  // 未拆分的间距与圆角保留总值入口，防止新增分项悄悄盖过令牌或统一值。
  const split = new Set<LinkField>([...sides, ...corners, 'rowGap', 'columnGap'])
  const available = fields.filter(field => !split.has(field) || link.rows.some(row => row.field === field))
  const snapshot = breakpointLink(doc, pageId, link.nodes, !!link.issue, undefined, available)
  const rows = snapshot.rows.map(row => {
    const field = row.field as PrecisionField
    const protectedCount = row.members.filter(member => member.bound || member.constraint).length
    return { ...row, field, range: limits[field], protectedCount }
  })
  return { ...snapshot, rows }
}

export type PrecisionLink = ReturnType<typeof precisionLink>

export function precisionCommand(link: PrecisionLink, edits: PrecisionEdits, targets: Device[]) {
  if (link.issue) return
  const batch = styleBatch()
  for (const { field, members, range } of link.rows) {
    const edit = edits[field]
    if (!edit) continue
    for (const device of devices) {
      const value = edit[device]
      if (!targets.includes(device) || value === undefined) continue
      if (value === 'inherit' ? device === 'desktop' :
        !Number.isFinite(value) || value < range.min || value > range.max ||
        (range.step === 1 && !Number.isInteger(value))) return
      for (const { node, bound, constraint, cells } of members) {
        if (constraint) continue
        const cell = cells[device]
        if (value === 'inherit') {
          if (cell.override) delete batch.edit(node, device)[field]
          continue
        }
        if (bound) continue
        // 同批写桌面时按新底值去重；原本显式的同值覆盖仍需保留。
        const follows = device !== 'desktop' && !cell.override
        const current = follows && targets.includes('desktop') ? edit.desktop ?? cell.value : cell.value
        if (current !== value) batch.edit(node, device)[field] = value
      }
    }
  }
  return batch.command()
}
