import { h, render } from 'vue'
import { isPortfolio, type Portfolio } from '../model'
import PortfolioSite from '../runtime/PortfolioSite.vue'
import { imageUrl, readData } from '../runtime/images'
import css from '../runtime/site.css?raw'

export function checkSite(doc: Portfolio) {
  if (!doc.title.trim() || !doc.blocks.length || !isPortfolio(doc)) return { id: '', reason: 'invalid' }
  for (const b of doc.blocks) {
    if (!b.title.trim()) return { id: b.id, reason: 'missingTitle' }
    if (b.kind === 'works' && (!b.items.length || b.items.some(item => !item.image || !item.title.trim()))) {
      return { id: b.id, reason: 'missingWork' }
    }
  }
}

export class ExportImageError extends Error {
  constructor(readonly blockId: string, cause: unknown) {
    super('无法嵌入区块图片', { cause })
  }
}

async function embed(key: string) {
  const response = await fetch(imageUrl(key))
  if (!response.ok) throw new Error('图片读取失败')
  const file = await response.blob()
  if (!file.size || file.type !== 'image/webp') throw new Error('图片格式无效')
  return readData(file)
}

// 导出以调用时的不可变文档为准。访客组件在离屏节点只渲染一次，不复制编辑器 DOM。
export async function exportHtml(doc: Portfolio, resolve = embed) {
  if (checkSite(doc)) throw new Error('请补齐页面内容')
  const builtins = new Map<string, string>()
  for (const block of doc.blocks) {
    for (const key of [block.image, ...block.items.map(work => work.image)]) {
      if (key && !key.startsWith('data:') && !builtins.has(key)) builtins.set(key, block.id)
    }
  }
  const images: Record<string, string> = {}
  await Promise.all([...builtins].map(async ([key, id]) => {
    try {
      images[key] = await resolve(key)
    } catch (error) {
      throw new ExportImageError(id, error)
    }
  }))
  const page = document.implementation.createHTMLDocument()
  page.title = doc.title
  page.documentElement.lang = 'zh-CN'
  const charset = page.createElement('meta')
  charset.setAttribute('charset', 'utf-8')
  page.head.prepend(charset)
  const viewport = page.createElement('meta')
  viewport.name = 'viewport'
  viewport.content = 'width=device-width, initial-scale=1'
  const style = page.createElement('style')
  style.textContent = 'body{margin:0}@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}' + css
  page.head.append(viewport, style)
  const node = document.createElement('div')
  try {
    render(h(PortfolioSite, { doc, embedded: images }), node)
    page.body.append(node.firstElementChild!.cloneNode(true))
    return '<!DOCTYPE html>\n' + page.documentElement.outerHTML
  } finally {
    render(null, node)
  }
}

export async function downloadPage(doc: Portfolio) {
  const html = await exportHtml(doc)
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a')
  link.download = doc.title.trim().replace(/[\\/:*?"<>|]/g, '_') + '.html'
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
