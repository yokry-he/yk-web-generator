import type { Portfolio } from './index'

const maxImageLength = 2 * 1024 * 1024
const imageHeader = /^data:image\/(jpeg|png|webp);base64,/

function isImage(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > maxImageLength) return false
  if (value === '' || value === 'hero' || value === 'cabin' || value === 'museum') return true

  const header = imageHeader.exec(value)
  if (!header) return false
  const data = value.slice(header[0].length)
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return false

  // MIME 可由草稿伪造。只解码前 12 字节核对文件签名，不为整张图分配解码副本。
  const bytes = atob(data.slice(0, 16))
  switch (header[1]) {
    case 'jpeg': return bytes.startsWith('\xff\xd8\xff')
    case 'png': return bytes.startsWith('\x89PNG\r\n\x1a\n')
    case 'webp': return bytes.startsWith('RIFF') && bytes.slice(8) === 'WEBP'
    default: return false
  }
}

function isDomain(host: string): boolean {
  return host.length <= 253 && host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}

export function isSafeLink(value: string): boolean {
  if (value === '') return true
  if (typeof value !== 'string' || value.length > 300) return false
  // 在 URL 解析器折叠空白或修正斜杠之前拒绝可疑输入，包括邮件头换行。
  if (/[\s\x00-\x1f\x7f-\x9f<>"'\\]|%0[ad]/i.test(value)) return false
  if (/^mailto:/i.test(value)) {
    const domain = /^mailto:[\w+-]+(?:\.[\w+-]+)*@([^?#]+)(?:\?[^#]*)?$/i.exec(value)?.[1]
    return !!domain && domain.includes('.') && isDomain(domain)
  }
  // URL 会丢弃空的用户名，只在原始地址的主机段排除凭据，保留路径中的 @。
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1]
  if (!authority || authority.includes('@')) return false
  try {
    const { hostname } = new URL(value)
    return hostname.startsWith('[') || isDomain(hostname.replace(/\.$/, ''))
  } catch {
    return false
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit
}

function registerId(value: unknown, ids: Set<string>): boolean {
  if (typeof value !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value) || ids.has(value)) return false
  ids.add(value)
  return true
}

export function isPortfolio(value: unknown): value is Portfolio {
  if (!isRecord(value) || value.schema !== 1 || !isText(value.title, 60)) return false
  if (value.theme !== 'forest' && value.theme !== 'ink' && value.theme !== 'clay' && value.theme !== 'blue') return false
  if (!Array.isArray(value.blocks) || value.blocks.length > 16) return false

  // 导出的单页中，区块和所有画廊的作品共享同一个锚点空间。
  const ids = new Set<string>()
  for (const block of value.blocks) {
    if (!isRecord(block) || !registerId(block.id, ids)) return false
    if (block.kind !== 'hero' && block.kind !== 'about' && block.kind !== 'works' && block.kind !== 'contact') return false
    if (block.align !== 'left' && block.align !== 'center') return false
    if (!isText(block.title, 100) || !isText(block.body, 1200) || !isImage(block.image)) return false
    if (typeof block.link !== 'string' || !isSafeLink(block.link)) return false
    if (!Array.isArray(block.items) || block.items.length > 12) return false
    for (const item of block.items) {
      if (!isRecord(item) || !registerId(item.id, ids)) return false
      if (!isText(item.title, 100) || !isText(item.caption, 100) || !isImage(item.image)) return false
    }
  }
  return true
}
