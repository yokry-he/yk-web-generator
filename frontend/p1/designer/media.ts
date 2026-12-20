import type { DesignDoc, DesignNode, MediaItem } from './model'

export const maxMediaCount = 24
export const maxMediaLength = 700_000
export const webpPrefix = 'data:image/webp;base64,'

export function mediaLength(items: MediaItem[]) {
  return items.reduce((sum, item) => sum + item.src.length, 0)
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

// 统计原始字段而非合成后的样式：继承不重复计数，被覆盖、隐藏或锁定的引用也不能丢失。
export function mediaReferences(doc: DesignDoc) {
  const counts = new Map<string, number>()
  function add(id?: string) {
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  function visit(node: DesignNode) {
    add(node.asset)
    add(node.style.backgroundImage)
    add(node.tablet?.backgroundImage)
    add(node.mobile?.backgroundImage)
    node.widget?.items.forEach((item) => add(item.asset))
    node.children.forEach(visit)
  }
  doc.pages.forEach((page) => page.nodes.forEach(visit))
  return counts
}
