import { createHistory } from './engine'
import type { DesignDoc, DesignPage } from './model'

export function blankPage(name: string): DesignPage {
  return { id: crypto.randomUUID(), name, nodes: [] }
}

// 只在全部删页命令成功后更新蓝图快照，返回被移除的页面供保存前确认。
export function syncPages(doc: DesignDoc, names: string[]): DesignPage[] {
  if (!names.length) throw new Error('至少保留一个页面')
  const wanted = new Set(names)
  const removed = doc.pages.filter((page) => !wanted.has(page.name))
  let pages = doc.pages
  if (removed.length) {
    // 共用一次文档校验；锁检查和跨页链接清理由设计器的不可变命令完成。
    const draft = createHistory(doc)
    for (const { id } of removed) {
      // 全量替换时，在删除最后一页前才插入新页，避免临时超出 1 至 40 页的限制。
      if (draft.doc.pages.length === 1) draft.dispatch(id, { type: 'addPage', page: blankPage(names[0]) })
      draft.dispatch(id, { type: 'removePage', id })
    }
    pages = draft.doc.pages
  }
  const existing = new Map(pages.map((page) => [page.name, page]))
  doc.pages = names.map((name) => existing.get(name) ?? blankPage(name))
  return removed
}
