import type { DesignDoc, DesignNode } from '../designer/model'
import { dataLimit } from '../designer/dataset'
import { isDatasetFeed } from '../designer/publicDataset'

export interface PublicSnapshot {
  feed: string
  page: string
  uses: number
  rows: Record<string, string>[]
  reason?: string
}

// 集合在绑定后仍可改名或调整公开列，因此导出前与独立站构建时都需检查所有引用。
export function collectionFeeds(design: DesignDoc, models = design.collections ?? []) {
  const charts = new Set<string>()
  const byKey = new Map(models.map(model => [model.key, model]))
  function visit(node: DesignNode) {
    const fields = node.widget?.dataset
    if (fields?.feed) {
      const model = byKey.get(fields.feed)
      if (model) {
        const { publish } = model
        if (!publish || publish.label !== fields.label || publish.value !== fields.value)
          throw Error('请在管理数据集中重新绑定「' + model.name + '」的公开列')
        if (node.widget?.kind === 'chart') {
          if (!model.fields.some(f => f.key === publish.value && f.kind === 'number'))
            throw Error('图表「' + model.name + '」的数值列需要数字类型')
          charts.add(model.key)
        }
      }
    }
    node.children.forEach(visit)
  }
  for (const page of design.pages) page.nodes.forEach(visit)
  return [...charts]
}

// 预检和独立工程构建共用此投影。只接收已校验的设计，不读取蓝图、变量、表单或环境。
export function publicSnapshots(design: DesignDoc) {
  const feeds = new Map<string, PublicSnapshot>()
  function visit(node: DesignNode, page: string) {
    const widget = node.widget
    const fields = widget?.dataset
    if (widget && fields?.feed && isDatasetFeed(fields.feed)) {
      const { feed, label, value } = fields
      const rows = widget.items.map(item => ({ [label]: item.label, [value]: item.value }))
      const body = JSON.stringify(rows)
      const previous = feeds.get(feed)
      if (previous) {
        previous.uses++
        // 同一外部源可映射多组列，但不能从两份不同快照猜测行关系或合并公开字段。
        if (JSON.stringify(previous.rows) !== body) previous.reason = '同名数据源的列或内容不一致'
      } else {
        const snapshot: PublicSnapshot = { feed, page, rows, uses: 1 }
        if (label.trim() !== label || value.trim() !== value) snapshot.reason = '列名首尾有空白'
        else if (new TextEncoder().encode(body).length > dataLimit) snapshot.reason = '对象数组超过 256 KiB'
        feeds.set(feed, snapshot)
      }
    }
    node.children.forEach(child => visit(child, page))
  }
  for (const page of design.pages) page.nodes.forEach(node => visit(node, page.name))
  return [...feeds.values()]
}
