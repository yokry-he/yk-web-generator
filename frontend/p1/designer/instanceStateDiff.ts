import { findNode } from './engine'
import { replaceField } from './inspector'
import { slotDisplay, slotValue } from './instanceSlots'
import type { DesignNode, NodePatch } from './model'
import type { ButtonMode } from './buttonStates'

export const instanceModes = [
  { value: '', label: '跟随源组件' },
  { value: 'normal', label: '普通' },
  { value: 'toggle', label: '点按切换' },
  { value: 'selected', label: '初始选中' },
  { value: 'disabled', label: '禁用' },
] satisfies { value: ButtonMode | ''; label: string }[]

interface StateDiff {
  key: string
  label: string
  before: string
  after: string
  restore: () => NodePatch
}

function restoreItem<T extends { id: string }>(current: T[] = [], initial: T[] = [], id: string) {
  const kept = current.filter(item => item.id !== id)
  const original = initial.find(item => item.id === id)
  if (original) kept.push(original)
  return kept
}

export function stateDifferences(source: DesignNode, node: DesignNode, draft: DesignNode) {
  const rows: StateDiff[] = []
  if ((node.variantId ?? '') !== (draft.variantId ?? '')) {
    const name = (id?: string) => id ? source.variants?.find(item => item.id === id)?.name ?? '已失效' : '跟随源组件'
    rows.push({
      key: 'variant', label: '外观变体', before: name(node.variantId), after: name(draft.variantId),
      restore: () => ({ variantId: node.variantId ?? '' }),
    })
  }
  if (node.style.buttonMode !== draft.style.buttonMode) {
    const mode = (item: DesignNode) => instanceModes.find(m => m.value === item.style.buttonMode)?.label ?? '跟随源组件'
    rows.push({
      key: 'mode', label: '按钮模式', before: mode(node), after: mode(draft),
      restore: () => ({ style: replaceField(draft.style, 'buttonMode', node.style.buttonMode) }),
    })
  }
  for (const field of source.componentProps ?? []) {
    const before = slotValue(source, node, field)
    const after = slotValue(source, draft, field)
    if (before.value === after.value && before.legacy === after.legacy) continue
    const target = findNode([source], field.targetId)
    if (!target) continue
    const inherited = slotDisplay(field.kind === 'visible' ? !target.hidden : target.text)
    const display = (entry: typeof before) => entry.value === undefined ? '跟随源：' + inherited
      : (entry.legacy ? '旧文案：' : '覆盖：') + slotDisplay(entry.value)
    rows.push({
      key: 'prop:' + field.id, label: field.name, before: display(before), after: display(after),
      restore() {
        const patch: NodePatch = { propValues: restoreItem(draft.propValues, node.propValues, field.id) }
        // 从旧文案迁到属性后，撤回这一项必须恢复原来的存储位置，不能清掉同组其它属性。
        if (before.legacy) {
          if (target.id === source.id) patch.customText = node.customText
          else patch.textOverrides = restoreItem(draft.textOverrides, node.textOverrides, target.id)
        }
        return patch
      },
    })
  }
  return rows
}
