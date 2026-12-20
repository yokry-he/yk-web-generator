// @vitest-environment happy-dom
import { it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPortfolio } from '../model'
import PortfolioSite from './PortfolioSite.vue'
import { exportHtml, checkSite } from '../export'

it('空作品集不留下空区块或失效的导航链接', () => {
  const doc = createPortfolio()
  const works = doc.blocks.find(b => b.kind === 'works')!
  works.items = []
  const site = mount(PortfolioSite, { props: { doc } })
  expect(site.text()).not.toContain(works.title)
  expect(site.findAll('a[href^="#"]').every(a => site.find(a.attributes('href')!).exists())).toBe(true)
  site.unmount()
})

it('独立文件与预览内容一致，嵌入图片且不包含工作台或可执行脚本', async () => {
  const doc = createPortfolio()
  doc.title = '</title><script>alert(1)</script>'
  doc.blocks[0]!.title = '标题 & <img src=x onerror=alert(0)>'
  const image = 'data:image/webp;base64,AA=='
  const resolve = vi.fn(async () => image)
  const pending = exportHtml(doc, resolve)
  const html = await pending
  const result = new DOMParser().parseFromString(html, 'text/html')
  expect(result.title).toBe(doc.title)
  expect(result.querySelector('h1')!.textContent).toBe(doc.blocks[0]!.title)
  expect(result.querySelectorAll('img')).toHaveLength(3)
  expect([...result.querySelectorAll('img')].every(img => img.getAttribute('src') === image)).toBe(true)
  expect(result.querySelector('script, [onerror], [data-editing], [contenteditable], link[rel=stylesheet]')).toBeNull()
  expect(result.querySelector('style')!.textContent).toContain('.folio-hero')
  expect(result.querySelector('a[href^="mailto:"]')).toBeTruthy()
  expect(resolve).toHaveBeenCalledTimes(3)
})

it('导出前指出错误所在区块，缺失资源不能伪装为成功', async () => {
  const doc = createPortfolio()
  const works = doc.blocks.find(b => b.kind === 'works')!
  works.items[0]!.image = ''
  expect(checkSite(doc)?.id).toBe(works.id)
  await expect(exportHtml(doc)).rejects.toThrow()
  works.items[0]!.image = 'cabin'
  await expect(exportHtml(doc, async key => {
    if (key === 'cabin') throw new Error('offline')
    return 'data:image/webp;base64,AA=='
  })).rejects.toMatchObject({ blockId: works.id })
})

it('删除全部区块后不能交付空白网页', () => {
  expect(checkSite({ ...createPortfolio(), blocks: [] })?.reason).toBe('invalid')
})
