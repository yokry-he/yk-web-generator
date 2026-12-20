import { startDesign } from '../designer/presets'
import { sourcesFor } from '../designer/instances'
import type { DesignDoc, DesignNode } from '../designer/model'
import { specification } from '../visitor/specification'
import type { Project } from '../studio'

// 仅检查链接和流程的静态可达性。条件、显隐和禁用状态仍应在真实设备上验收。
function unlinkedPages(design: DesignDoc) {
  const sources = sourcesFor(design)
  const pages = new Map(design.pages.map((page) => [page.id, page]))
  const reached = new Set<string>([design.pages[0]!.id])
  const visited = new Set<string>()
  function visit(node: DesignNode) {
    if (visited.has(node.id)) return
    visited.add(node.id)
    if (node.href?.startsWith('#') && node.href.length > 1) reached.add(node.href.slice(1))
    for (const step of node.steps ?? []) if (step.action === 'navigate') reached.add(step.target)
    const linked = node.sourceId && sources.get(node.sourceId)
    if (linked) visit(linked)
    node.children.forEach(visit)
  }
  for (const id of reached) pages.get(id)?.nodes.forEach(visit)
  return design.pages.filter((p) => !reached.has(p.id) && p.nodes.length).map((p) => p.name)
}

export function planDelivery(source: Project) {
  if (source.archived || source.summaryOnly || !source.design) throw new Error('请选择有已保存设计的活动项目')
  const design = startDesign(source)
  const { builtins, media, forms, bookings } = specification(design)
  return {
    site: { name: source.name, design: { ...design, media }, builtins },
    forms,
    bookings,
    dynamic: !!(bookings || forms.length),
    unlinked: unlinkedPages(design),
    empty: design.pages.filter((p) => !p.nodes.length).map((p) => p.name),
  }
}
