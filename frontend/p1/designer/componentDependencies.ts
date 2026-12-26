import type { componentIndex } from './componentImpact'
import type { DesignNode, DesignPage } from './model'

type Index = ReturnType<typeof componentIndex>
interface Edge {
  owner: DesignNode
  target: string
  site: DesignNode
  page: DesignPage
}

// 同源的多个插槽各保留一条边；菱形依赖只继续展开一次，异常回边也不会递归。
export function componentDependencies(index: Index, root: string, reverse: boolean) {
  const edges = new Map<string, Edge[]>()
  function connect(edge: Edge) {
    const key = reverse ? edge.target : edge.owner.id
    const list = edges.get(key) ?? []
    list.push(edge)
    edges.set(key, list)
  }
  for (const [target, owner] of index.owners) {
    const entry = index.sources.get(target)
    if (entry) connect({ owner, target, site: entry.node, page: entry.page })
  }
  for (const [target, sites] of index.consumers) {
    for (const { owner, node, page } of sites)
      if (owner) connect({ owner, target, site: node, page })
  }
  const queue = new Map([[root, 0]])
  const rows = []
  for (const [id, depth] of queue) {
    for (const edge of edges.get(id) ?? []) {
      const next = reverse ? edge.owner.id : edge.target
      const source = index.sources.get(edge.target)
      const variant = source?.node.variants?.find(item => item.id === edge.site.variantId)
      rows.push({ ...edge, depth: depth + 1, source, variant, destination: index.sources.get(next) })
      if (source && !queue.has(next)) queue.set(next, depth + 1)
    }
  }
  return { rows, count: queue.size - 1 }
}
