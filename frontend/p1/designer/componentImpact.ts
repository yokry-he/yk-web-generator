import type { DesignDoc, DesignNode, DesignPage } from './model'
import { componentTitle } from './reusableCatalog'

interface UseSite {
  node: DesignNode
  page: DesignPage
  owner?: DesignNode
}

// 内层源本身也是外层源的内容。只记录最近的外层源，间接关系由遍历推导。
export function componentIndex(doc: DesignDoc) {
  const consumers = new Map<string, UseSite[]>()
  const sources = new Map<string, { node: DesignNode; page: DesignPage }>()
  const owners = new Map<string, DesignNode>()
  function visit(page: DesignPage, node: DesignNode, owner?: DesignNode) {
    if (node.kind === 'instance' && node.sourceId) {
      const list = consumers.get(node.sourceId) ?? []
      list.push({ node, page, owner })
      consumers.set(node.sourceId, list)
    }
    if (node.reusable) {
      sources.set(node.id, { node, page })
      if (owner) owners.set(node.id, owner)
    }
    for (const child of node.children) visit(page, child, node.reusable ? node : owner)
  }
  for (const page of doc.pages) for (const node of page.nodes) visit(page, node)
  return { sources, owners, consumers }
}

export function componentImpact(doc: DesignDoc, sourceId: string, variantId?: string, index = componentIndex(doc)) {
  const { sources, owners, consumers } = index
  const queue = new Set([sourceId])
  const rows = []
  for (const id of queue) {
    const direct = id === sourceId
    const owner = owners.get(id)
    // 变体只作用于明确选择它的实例，不改变源本身在父容器中的外观。
    if (owner && !(direct && variantId)) queue.add(owner.id)
    for (const site of consumers.get(id) ?? []) {
      if (direct && variantId && site.node.variantId !== variantId) continue
      if (site.owner) queue.add(site.owner.id)
      const n = site.node
      const overrides = (n.propValues?.length ?? 0) + (n.textOverrides?.length ?? 0) +
        Number(!!n.customText) + (n.tokenRefs?.length ?? 0) +
        Object.keys(n.style).length + Object.keys(n.mobile ?? {}).length + Object.keys(n.tablet ?? {}).length
      rows.push({ ...site, direct, overrides, via: direct ? undefined : sources.get(id) })
    }
  }
  return {
    rows,
    source: sources.get(sourceId)?.node,
    pages: new Set(rows.map((row) => row.page.id)).size,
    direct: rows.filter((row) => row.direct).length,
    overridden: rows.filter((row) => row.overrides).length,
  }
}

// 源内的普通子容器可作为插槽，不越过其他源的复用边界。
export function nestingSlots(root: DesignNode) {
  const slots: { node: DesignNode; label: string; value: string }[] = []
  function collect(node: DesignNode, path: string) {
    if (node.kind !== 'section' || node.locked || (node !== root && node.reusable)) return
    slots.push({ node, label: path ? path + ' · ' + componentTitle(node) : '源容器末尾', value: node.id })
    node.children.forEach((child, i) => collect(child, path ? path + '.' + (i + 1) : String(i + 1)))
  }
  collect(root, '')
  return slots
}
