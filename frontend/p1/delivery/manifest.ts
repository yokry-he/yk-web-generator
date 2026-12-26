import { startDesign } from '../designer/presets'
import { sourcesFor } from '../designer/instances'
import type { DesignDoc, DesignNode } from '../designer/model'
import { specification } from '../visitor/specification'
import type { Project } from '../studio'
import { copyEntries } from '../designer/presentation'
import { collectionFeeds, publicSnapshots } from './publicSnapshots'

// 仅检查链接和流程的静态可达性。条件、显隐和禁用状态仍应在真实设备上验收。
function unlinkedPages(design: DesignDoc) {
  // 项目外框会为每个页面构建入口，空白首页则仍然只显示空状态。
  if (design.presentation && design.presentation.layout !== 'original' && design.pages[0].nodes.length) return []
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
  const design = { ...startDesign(source) }
  collectionFeeds(design)
  const pageCopy = design.collections?.some(m =>
    m.key === 'page-copy' && m.publish?.label === 'variable' && m.publish.value === 'copy')
  if (pageCopy && !design.variables?.length) throw Error('请先在项目数据中添加页面文案使用的变量')
  // 集合定义仅在服务端嵌入，访客只接收显式发布的两列数据。
  delete design.collections
  // 不把已经删除的页面分组、图层原文和失效译文带入独立工程。
  if (design.presentation) {
    const config = { ...design.presentation }
    const ids = new Set(design.pages.map((page) => page.id))
    if (config.groups) {
      config.groups = config.groups.filter((g) => ids.has(g.id))
      if (!config.groups.length || config.layout === 'original') delete config.groups
    }
    if (config.layout === 'original') delete config.brandText
    if (config.translations) {
      const originals = new Map(design.pages.flatMap(copyEntries).map((e) => [e.id, e.source]))
      config.translations = config.translations.filter((r) => originals.get(r.id) === r.source &&
        (config.languageSwitch || config.locale === r.locale))
      if (!config.translations.length) delete config.translations
    }
    design.presentation = config
  }
  const { builtins, media, forms, bookings } = specification(design)
  return {
    site: { name: source.name, design: { ...design, media }, builtins, ...(pageCopy ? { pageCopy: true } : {}) },
    forms,
    bookings,
    snapshots: publicSnapshots(design),
    dynamic: !!(bookings || forms.length || source.design.collections?.length),
    unlinked: unlinkedPages(design),
    empty: design.pages.filter((p) => !p.nodes.length).map((p) => p.name),
  }
}
