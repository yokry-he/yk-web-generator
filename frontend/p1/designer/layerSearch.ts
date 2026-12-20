import { labels } from './canvasStyle'
import { resolveInstance } from './instances'
import type { indexLayers } from './layerMove'
import type { DesignNode, Variable } from './model'
import { resolveText } from './variables'
import { widgetLabels } from './widgets'

// 保留全页编号，隔离与退出后仍能用同一个编号找回深层图层。
export function layerSearchPath(
  layers: ReturnType<typeof indexLayers>,
  id: string,
  label: (id: string) => string,
) {
  const layer = layers.get(id)
  if (!layer) return ''
  const path = []
  for (let parent = layer.parent; parent && layers.has(parent.node.id); parent = parent.parent) {
    path.unshift(label(parent.node.id))
  }
  return ['#' + layer.number, ...path].join(' / ')
}

export function layerSearchText(
  node: DesignNode,
  variables?: Variable[],
  sources?: ReadonlyMap<string, DesignNode>,
) {
  const source = node.sourceId ? sources?.get(node.sourceId) : undefined
  const content = source ? resolveInstance(node, source) : node
  const fields = [node.kind, labels[node.kind], content.name]
  // 图层面板称“区块”，画布称“容器”，两种称呼都应能找到。
  if (node.kind === 'section') fields.push('区块')
  if (content.widget) fields.push(content.widget.kind, widgetLabels[content.widget.kind])

  function addCopy(item: DesignNode) {
    const text = item.customText || item.text
    fields.push(text)
    const resolved = resolveText(text, variables)
    if (text !== resolved) fields.push(resolved)
    if (item.form) {
      fields.push(item.form.submit, item.form.success)
      for (const field of item.form.fields) fields.push(field.label)
    }
    if (item.widget) {
      for (const entry of item.widget.items) fields.push(entry.label, entry.value)
    }
    // 关联实例只有一个真实图层，内部生效文案命中时定位实例，不引入源页面的行。
    if (source) item.children.forEach(addCopy)
  }
  addCopy(content)
  return fields.join('\n').toLowerCase()
}
