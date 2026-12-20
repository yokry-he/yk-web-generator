import type { DesignDoc, DesignNode } from './model'

export const binding = /\{\{\s*([A-Za-z][A-Za-z0-9_]{0,31})\s*\}\}/g

// 统计文档中真实写入的引用，源文案不随关联实例数重复计数。
export function bindingCounts(doc: DesignDoc) {
  const counts = new Map<string, number>()
  function count(value: string) {
    for (const [, key] of value.matchAll(binding)) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  function visit(node: DesignNode) {
    count(node.text)
    if (node.customText) count(node.customText)
    node.propValues?.forEach(({ value }) => {
      if (typeof value === 'string') count(value)
    })
    node.textOverrides?.forEach((item) => count(item.text))
    node.children.forEach(visit)
  }
  doc.pages.forEach((page) => page.nodes.forEach(visit))
  return counts
}
