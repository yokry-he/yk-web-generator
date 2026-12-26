import { variantFields, type ComponentVariant } from './model'
import type { VariantField, VariantStyle } from './variant'

// 顺序靠后的外观优先。来源选择只影响冲突字段，零值和无阴影也是显式取值。
export function composeAppearance(items: ComponentVariant[], picks: Partial<Record<VariantField, string>>) {
  const style: VariantStyle = {}
  const conflicts = []
  for (const field of variantFields) {
    const candidates = items.filter(item => item.style[field] !== undefined)
    const last = candidates.at(-1)
    if (!last) continue
    const conflict = candidates.some(item => item.style[field] !== last.style[field])
    const winner = conflict && candidates.find(item => item.id === picks[field]) || last
    Object.assign(style, { [field]: winner.style[field] })
    if (conflict) conflicts.push({ field, candidates, winner })
  }
  return { style, conflicts }
}
