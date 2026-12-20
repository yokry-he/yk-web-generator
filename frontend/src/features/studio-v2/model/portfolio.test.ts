import { describe, expect, it } from 'vitest'
import { createBlock, createPortfolio, createWork } from './index'

describe('山野工作室样例', () => {
  it('以访客阅读顺序提供完整的单页内容和内置图片引用', () => {
    const doc = createPortfolio()
    expect(doc).toMatchObject({ schema: 1, title: '山野工作室', theme: 'forest' })
    expect(doc.blocks.map(block => block.kind)).toEqual(['hero', 'works', 'about', 'contact'])
    const [hero, works, about, contact] = doc.blocks
    expect(hero).toMatchObject({
      title: '山野建筑事务所', body: '自然与建筑之间，留一点呼吸。', image: 'hero',
    })
    expect(works.title).toBe('精选作品')
    expect(works.items).toMatchObject([
      { title: '林间居所', image: 'cabin' },
      { title: '白石美术馆', image: 'museum' },
    ])
    for (const item of works.items) {
      expect(item.caption).toMatch(/[\u4e00-\u9fff]{2,}.*20\d{2}/)
    }
    expect(about).toMatchObject({ title: '关于我们', image: '' })
    expect(about.body).toContain('建筑')
    expect(contact).toMatchObject({ title: '联系我们', link: 'mailto:hello@example.com' })
  })

  it('每次创建独立的区块、作品和安全锚点', () => {
    const first = createPortfolio()
    const second = createPortfolio()
    const blocks = [...first.blocks, ...second.blocks, createBlock('works'), createBlock('works')]
    const items = [...blocks.flatMap(block => block.items), createWork(), createWork()]
    const ids = [...blocks, ...items].map(entry => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z][a-zA-Z0-9_-]*$/)
    expect(new Set(blocks.map(block => block.items)).size).toBe(blocks.length)
    first.blocks[1].items[0].title = '已编辑'
    expect(second.blocks[1].items[0].title).toBe('林间居所')
  })
})
