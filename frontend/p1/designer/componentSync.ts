import { slotDisplay, slotValue } from './instanceSlots'
import type { DesignNode, NodePatch } from './model'

// 仅拉取同源实例的命名属性状态。未覆盖表示恢复跟随，不能把源当前值写成固定值。
export function componentSync(source: DesignNode, donor: DesignNode, target: DesignNode) {
  const valid = source.reusable && donor.id !== target.id && !target.locked &&
    [donor, target].every(node => node.kind === 'instance' && node.sourceId === source.id)
  const display = (value?: string | boolean) => value === undefined ? '跟随源' : slotDisplay(value)
  const rows = (valid ? source.componentProps ?? [] : []).flatMap(field => {
    const before = slotValue(source, target, field)
    const after = slotValue(source, donor, field)
    if (before.value === after.value) return []
    return [{ field, before: display(before.value), after: display(after.value), value: after.value }]
  })
  function patch(ids: string[]): NodePatch | undefined {
    const changes = rows.filter(row => ids.includes(row.field.id))
    if (!changes.length || changes.length !== ids.length) return
    const propValues = (target.propValues ?? []).filter(item => !ids.includes(item.id))
    const targets = new Set(changes.map(row => row.field.targetId))
    for (const { field, value } of changes)
      if (value !== undefined) propValues.push({ id: field.id, value })
    const result: NodePatch = { propValues }
    // 命名属性与同一图层的旧文案互斥，仅移除本次明确选中的覆盖。
    if (target.customText && targets.has(source.id)) result.customText = ''
    if (target.textOverrides?.some(item => targets.has(item.id)))
      result.textOverrides = target.textOverrides.filter(item => !targets.has(item.id))
    return result
  }
  return { rows, patch }
}
