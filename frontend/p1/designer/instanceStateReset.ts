import { instanceOverrides, type OverrideRow } from './instanceOverrides'
import type { DesignDoc, DesignNode, NodePatch } from './model'

export const overrideGroups = {
  variant: '变体', prop: '命名属性', text: '文案', token: '令牌',
  style: '桌面样式', tablet: '平板样式', mobile: '手机样式',
}

export function overrideGroup(row: OverrideRow) {
  const prefix = row.key.split(':', 1)[0]
  return prefix === 'root' || prefix === 'child' ? 'text' : prefix
}

// 同一数组或同一端的多条 reset() 均以旧快照为起点，不能用后一个补丁覆盖前一个。
export function planInstanceReset(doc: DesignDoc, source: DesignNode, node: DesignNode, keys: string[]) {
  if (!keys.length || node.locked || node.kind !== 'instance' || !source.reusable || node.sourceId !== source.id) return
  const selected = new Set(keys)
  const rows = instanceOverrides(doc, source, node).filter((row) => selected.has(row.key))
  if (rows.length !== keys.length) return
  const patch: NodePatch = {}
  if (selected.has('variant')) patch.variantId = ''
  if (selected.has('root')) patch.customText = ''
  const texts = node.textOverrides?.filter(({ id }) => !selected.has('child:' + id))
  if (texts && texts.length !== node.textOverrides?.length) patch.textOverrides = texts
  const values = node.propValues?.filter(({ id }) => !selected.has('prop:' + id))
  if (values && values.length !== node.propValues?.length) patch.propValues = values
  const refs = node.tokenRefs?.filter(({ field }) => !selected.has('token:' + field))
  if (refs && refs.length !== node.tokenRefs?.length) patch.tokenRefs = refs
  for (const scope of ['style', 'tablet', 'mobile'] as const) {
    const style = node[scope]
    if (!style) continue
    const entries = Object.entries(style)
    const kept = entries.filter(([key]) => !selected.has(scope + ':' + key))
    if (kept.length !== entries.length) patch[scope] = Object.fromEntries(kept)
  }

  // 只放回待比较的那一层，其他层使用还原后的值。每层只投影一次，避免逐行遍历源树。
  const next = { ...node, ...patch }
  const fallback = new Map<string, string>()
  function compare(layer: NodePatch, groups: string[]) {
    for (const row of instanceOverrides(doc, source, { ...next, ...layer })) {
      if (groups.includes(overrideGroup(row))) fallback.set(row.key, row.restored)
    }
  }
  if (patch.style && patch.variantId === '') compare({ style: node.style }, ['style'])
  if (patch.tokenRefs && (patch.style || patch.variantId === '')) compare({ tokenRefs: node.tokenRefs }, ['token'])
  if ((patch.mobile || patch.tablet) && (patch.tokenRefs || patch.style || patch.variantId === '')) {
    compare({ tablet: node.tablet, mobile: node.mobile }, ['tablet', 'mobile'])
  }
  return { patch, rows: rows.map((row) => ({ ...row, restored: fallback.get(row.key) ?? row.restored })) }
}
