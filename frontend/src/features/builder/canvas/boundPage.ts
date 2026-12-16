import type { BuilderDocument, BuilderJsonValue, BuilderNode, BuilderPage } from '../core/types'

function boundProps(node: BuilderNode, sources: BuilderDocument['dataSources']) {
  let props = node.props
  for (const [field, binding] of Object.entries(node.bindings)) {
    if (typeof props[field] !== 'string' || !Object.hasOwn(sources, binding.sourceId)) continue
    let value: BuilderJsonValue | undefined = sources[binding.sourceId]
    for (const segment of binding.path.split('.')) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, segment)) {
        value = undefined
        break
      }
      value = (value as Record<string, BuilderJsonValue>)[segment]
    }
    if (typeof value === 'string') props = { ...props, [field]: value }
  }
  return props
}

export function boundPage(page: BuilderPage, sources: BuilderDocument['dataSources'], visitor = false): BuilderPage {
  if (visitor) {
    // 导出覆盖所有深度的节点。访客产物仅保留渲染所需的文本，不携带作者数据路径或备注。
    const root = { ...page.root }
    const pending = [root]
    while (pending.length) {
      const node = pending.pop()!
      node.props = boundProps(node, sources)
      node.bindings = {}
      node.editor = { locked: false }
      node.children = Object.fromEntries(Object.entries(node.children).map(([slot, group]) => {
        const children = group.map(child => ({ ...child }))
        pending.push(...children)
        return [slot, children]
      }))
    }
    return { ...page, root }
  }
  function bind(node: BuilderNode, depth: number): BuilderNode {
    if (depth > 64) return node
    const props = boundProps(node, sources)
    let children = node.children
    for (const [slot, group] of Object.entries(node.children)) {
      const resolved = group.map(child => bind(child, depth + 1))
      if (resolved.some((child, i) => child !== group[i])) children = { ...children, [slot]: resolved }
    }
    return props === node.props && children === node.children ? node : { ...node, props, children }
  }
  const root = bind(page.root, 0)
  return root === page.root ? page : { ...page, root }
}
