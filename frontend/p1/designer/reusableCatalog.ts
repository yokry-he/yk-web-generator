import { labels } from './canvasStyle'
import { canOverrideText } from './instances'
import { mediaReferences } from './media'
import type { DesignDoc, DesignNode, DesignPage } from './model'

interface Entry {
  node: DesignNode
  page: DesignPage
}

export const builtinNames: Record<string, string> = {
  hero: '山景',
  cabin: '木屋',
  museum: '美术馆',
  forest: '森林',
  cafe: '咖啡馆',
  form: '表单',
}

// 仅收集最外层源树；内层源的真实素材字段由 mediaReferences 统一统计一次。
export function componentMedia(doc: DesignDoc) {
  function roots(nodes: DesignNode[]): DesignNode[] {
    return nodes.flatMap((item) => item.reusable ? [item] : roots(item.children))
  }
  return mediaReferences({ ...doc, pages: doc.pages.map((page) => ({ ...page, nodes: roots(page.nodes) })) })
}

export function componentTitle(node: DesignNode) {
  const title = node.name?.trim() || node.text.trim()
  if (node.kind === 'instance') return title || node.customText?.trim() || '未命名实例'
  return title || labels[node.kind]
}

// 根文案仍由 customText 管理，选择器只接收源组件的后代。
export function childTextLayers(source: DesignNode) {
  const layers: DesignNode[] = []
  function visit(node: DesignNode) {
    if (canOverrideText(node)) layers.push(node)
    node.children.forEach(visit)
  }
  source.children.forEach(visit)
  return layers
}

// 只遍历文档中的实际图层，不展开实例。按页面和图层顺序保留每次引用，允许实例出现在源之前。
export function reusableCatalog(doc: DesignDoc) {
  const sources = new Map<string, Entry>()
  const instances = new Map<string, Entry[]>()
  function visit(nodes: DesignNode[], page: DesignPage) {
    for (const node of nodes) {
      if (node.kind === 'instance') {
        if (node.sourceId) {
          const list = instances.get(node.sourceId) ?? []
          list.push({ node, page })
          instances.set(node.sourceId, list)
        }
        continue
      }
      if (node.reusable) sources.set(node.id, { node, page })
      visit(node.children, page)
    }
  }
  for (const page of doc.pages) visit(page.nodes, page)
  return { sources, instances }
}
