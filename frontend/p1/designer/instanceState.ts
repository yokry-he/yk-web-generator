import { locate } from './engine'
import { componentImpact } from './componentImpact'
import { componentTitle } from './reusableCatalog'
import { replaceField } from './inspector'
import type { DesignDoc, DesignNode, NodePatch } from './model'

// 只沿真实父链查找。投影中的内层实例没有独立可写的副本。
export function instanceParent(doc: DesignDoc, id: string) {
  for (const page of doc.pages) {
    const position = locate(page.nodes, id)
    if (!position) continue
    for (let parent = position.parent; parent; parent = parent.parent) {
      if (parent.node.reusable) return parent.node
    }
    break
  }
}

export function instanceOwner(doc: DesignDoc, id: string) {
  const parent = instanceParent(doc, id)
  if (!parent) return
  const impact = componentImpact(doc, parent.id)
  return '位于源「' + componentTitle(parent) + '」内，关联 ' + impact.rows.length + ' 个外层实例'
}

// 生成最小补丁。草稿中重置后再填回同值不应因数组顺序不同写入历史。
export function stateChanges(node: DesignNode, draft: DesignNode) {
  const patch: NodePatch = {}
  if ((node.variantId ?? '') !== (draft.variantId ?? '')) patch.variantId = draft.variantId ?? ''
  if ((node.customText ?? '') !== (draft.customText ?? '')) patch.customText = draft.customText ?? ''
  if (node.style.buttonMode !== draft.style.buttonMode) {
    patch.style = replaceField(node.style, 'buttonMode', draft.style.buttonMode)
  }
  const values = new Map(node.propValues?.map((item) => [item.id, item.value]))
  if (values.size !== (draft.propValues?.length ?? 0) ||
      draft.propValues?.some((item) => values.get(item.id) !== item.value)) patch.propValues = draft.propValues ?? []
  const texts = new Map(node.textOverrides?.map((item) => [item.id, item.text]))
  if (texts.size !== (draft.textOverrides?.length ?? 0) ||
      draft.textOverrides?.some((item) => texts.get(item.id) !== item.text)) patch.textOverrides = draft.textOverrides ?? []
  return patch
}
