import type { DesignDoc, DesignNode, DesignPage, MediaItem } from './model'

export const maxMediaCount = 24
export const maxMediaLength = 700_000
export const webpPrefix = 'data:image/webp;base64,'

export function mediaLength(items: MediaItem[]) {
  return items.reduce((sum, item) => sum + item.src.length, 0)
}

// uploadBudget 已为一项（含可能新增的 media 键）预留空间。准备下一项时，
// 前面各项的元数据与分隔逗号需按实际 UTF-8 字节另计，不能占用素材正文额度。
export function mediaRoom(existing: MediaItem[], budget?: number, staged: MediaItem[] = []) {
  const available = maxMediaLength - mediaLength(existing)
  if (budget === undefined) return Math.max(0, available - mediaLength(staged))
  const encoder = new TextEncoder()
  const overhead = staged.reduce((sum, item) =>
    sum + encoder.encode(JSON.stringify({ ...item, src: '' })).length + 1, 0)
  return Math.max(0, Math.min(available, budget - overhead) - mediaLength(staged))
}

export function mediaBatchProblem(existing: MediaItem[], budget: number | undefined, staged: MediaItem[]) {
  if (!staged.length) return '没有可添加的图片'
  if (existing.length + staged.length > maxMediaCount) return '项目最多保存 24 张上传图片'
  if (staged.at(-1)!.src.length > mediaRoom(existing, budget, staged.slice(0, -1)))
    return '项目剩余容量已变化，请重新选择图片'
  return validMedia([...staged, ...existing]) ? '' : '图片格式或素材库容量不符合要求'
}

export function validMediaName(name: string) {
  return typeof name === 'string' && !!name.trim() && name.length <= 160 && [...name].length <= 80
}

// 除字符集外检查四字符分组、末尾补位和未使用的低位，避免容错解码放过非标准输入。
export function validUpload(id: string, src: string) {
  if (typeof id !== 'string' || !/^upload-[a-f0-9-]{36}$/.test(id)) return false
  if (typeof src !== 'string' || src.length > maxMediaLength || !src.startsWith(webpPrefix)) return false
  const data = src.slice(webpPrefix.length)
  if (!data.length || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return false
  if (data.endsWith('==')) return /[AQgw]==$/.test(data)
  return !data.endsWith('=') || /[AEIMQUYcgkosw048]=$/.test(data)
}

export function validMedia(items: MediaItem[]) {
  if (!Array.isArray(items) || items.length > maxMediaCount) return false
  let length = 0
  const ids = new Set<string>()
  for (const item of items) {
    if (
      !item ||
      ids.has(item.id) ||
      !validMediaName(item.name) ||
      typeof item.favorite !== 'boolean' ||
      typeof item.src !== 'string'
    )
      return false
    length += item.src.length
    if (length > maxMediaLength || !validUpload(item.id, item.src)) return false
    ids.add(item.id)
  }
  return true
}

export const mediaFields = {
  image: '图片图层', style: '桌面背景', tablet: '平板背景', mobile: '手机背景', carousel: '轮播图片',
}
type MediaField = keyof typeof mediaFields

// 数量和明细共用原始字段遍历。继承和实例展开不重复计数，锁定、隐藏或被覆盖的引用也保留。
function visitMedia(doc: DesignDoc, collect: (
  id: string, page: DesignPage, path: DesignNode[], position: string, field: MediaField, index?: number,
) => void) {
  const path: DesignNode[] = []
  function visit(page: DesignPage, nodes: DesignNode[], prefix = '') {
    nodes.forEach((node, i) => {
      path.push(node)
      const position = prefix + (i + 1)
      if (node.asset) collect(node.asset, page, path, position, 'image')
      for (const key of ['style', 'tablet', 'mobile'] as const) {
        const id = node[key]?.backgroundImage
        if (id) collect(id, page, path, position, key)
      }
      node.widget?.items.forEach((item, index) => {
        if (item.asset) collect(item.asset, page, path, position, 'carousel', index)
      })
      if (node.children.length) visit(page, node.children, position + '.')
      path.pop()
    })
  }
  doc.pages.forEach((page) => visit(page, page.nodes))
}

export function mediaReferences(doc: DesignDoc) {
  const counts = new Map<string, number>()
  visitMedia(doc, (id) => counts.set(id, (counts.get(id) ?? 0) + 1))
  return counts
}

export interface MediaUsage {
  pageId: string
  nodeId: string
  path: string
  field: MediaField
  label: string
  component: boolean
}

export function mediaUsage(doc: DesignDoc, title: (node: DesignNode) => string) {
  const uses = new Map<string, MediaUsage[]>()
  visitMedia(doc, (id, page, path, position, field, index) => {
    const node = path.at(-1)!
    const rows = uses.get(id) ?? []
    const slide = index === undefined ? '' : ' ' + (index + 1) + ' · ' + node.widget!.items[index].label
    rows.push({
      pageId: page.id, nodeId: node.id, field,
      path: page.name + ' / ' + position + ' · ' + path.map(title).join(' / '),
      label: mediaFields[field] + slide,
      component: path.some((layer) => layer.reusable),
    })
    uses.set(id, rows)
  })
  return uses
}
