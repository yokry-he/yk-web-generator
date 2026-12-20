import { describe, expect, it } from 'vitest'
import { createBlock, createPortfolio, createWork, isPortfolio, isSafeLink } from './index'

describe('作品集文档契约', () => {
  it('接受样例、全部主题、空文档与编辑中的空标题', () => {
    const doc = createPortfolio()
    expect(isPortfolio(doc)).toBe(true)
    expect(isPortfolio({ ...doc, blocks: [] })).toBe(true)
    doc.title = ''
    doc.blocks[1].title = ''
    doc.blocks[1].items[0].title = ''
    doc.blocks[1].align = 'center'
    for (const theme of ['forest', 'ink', 'clay', 'blue']) {
      expect(isPortfolio({ ...doc, theme })).toBe(true)
    }
  })

  it('拒绝未知版本、枚举值、错误字段类型和残缺的嵌套数据', () => {
    const doc = createPortfolio()
    const works = doc.blocks[1]
    const work = works.items[0]
    for (const value of [
      null, [], {}, { ...doc, schema: 2 }, { ...doc, theme: 'default' },
      { ...doc, title: 1 }, { ...doc, blocks: {} }, { ...doc, blocks: Array(1) },
    ]) expect(isPortfolio(value)).toBe(false)
    for (const block of [
      null, { ...works, kind: 'gallery' }, { ...works, align: 'right' },
      { ...works, body: false }, { ...works, title: [] }, { ...works, link: null },
      { ...works, items: null }, { ...works, items: Array(1) },
      { ...works, items: [null] }, { ...works, items: [{ ...work, caption: undefined }] },
    ]) expect(isPortfolio({ ...doc, blocks: [block] })).toBe(false)
  })

  it('允许同类区块和空画廊，最多 16 个区块、每个画廊 12 项', () => {
    const doc = createPortfolio()
    doc.blocks = Array.from({ length: 16 }, () => createBlock('works'))
    doc.blocks[0].items = Array.from({ length: 12 }, createWork)
    expect(isPortfolio(doc)).toBe(true)
    expect(isPortfolio({ ...doc, blocks: [...doc.blocks, createBlock('about')] })).toBe(false)
    doc.blocks[0].items.push(createWork())
    expect(isPortfolio(doc)).toBe(false)
  })

  it('整页共用一个锚点空间，包括不同画廊的作品', () => {
    const doc = createPortfolio()
    const [hero, works] = doc.blocks
    const work = works.items[0]
    for (const extra of [
      { ...hero },
      { ...hero, id: work.id },
      { ...createBlock('works'), items: [{ ...work }] },
      { ...createBlock('works'), items: [{ ...work, id: hero.id }] },
    ]) expect(isPortfolio({ ...doc, blocks: [...doc.blocks, extra] })).toBe(false)
    works.items.push({ ...work })
    expect(isPortfolio(doc)).toBe(false)
  })

  it('区块和作品都拒绝不安全的锚点', () => {
    for (const id of ['', '1id', 'a b', 'a#b', 'a/b', 'a.b', 'a"onclick="b', 'a\n']) {
      const doc = createPortfolio()
      doc.blocks[1].items[0].id = id
      expect(isPortfolio(doc)).toBe(false)
      doc.blocks = [{ ...createBlock('hero'), id }]
      expect(isPortfolio(doc)).toBe(false)
    }
  })

  it('名称、区块标题、正文、作品标题与说明均含上限，多一字即拒绝', () => {
    const doc = createPortfolio()
    const works = doc.blocks[1]
    const item = works.items[0]
    for (const [target, key, limit] of [
      [doc, 'title', 60], [works, 'title', 100], [works, 'body', 1200],
      [item, 'title', 100], [item, 'caption', 100],
    ] as const) {
      Object.assign(target, { [key]: '山'.repeat(limit) })
      expect(isPortfolio(doc)).toBe(true)
      Object.assign(target, { [key]: '山'.repeat(limit + 1) })
      expect(isPortfolio(doc)).toBe(false)
      Object.assign(target, { [key]: '' })
    }
  })
})

describe('链接边界', () => {
  it.each([
    '', 'https://example.com/作品?q=山&n=1#top', 'HTTP://localhost:8080/', 'https://[::1]/@studio',
    'mailto:hello@example.com', 'mailto:hello+art@example.com?subject=New%20project',
    'https://example.com/'.padEnd(300, 'a'),
  ])('接受 %s', link => {
    expect(isSafeLink(link)).toBe(true)
    expect(isPortfolio({ ...createPortfolio(), blocks: [{ ...createBlock('contact'), link }] })).toBe(true)
  })

  it.each([
    'javascript:alert(1)', 'JaVaScRiPt:1', 'data:text/html,x', 'file:///tmp', '//example.com',
    'ftp://example.com', 'https:', 'http:///example.com', 'https://[bad', 'https://a@evil.test',
    'https://@example.com', 'https://example..com', 'https://.',
    'https://example.com\\@evil.test', ' https://example.com', 'https://a/\tb',
    'https://example.com/"onclick="x', 'mailto:', 'mailto:not-an-address',
    'mailto:studio..art@example.com', 'mailto:a@-example.com', 'mailto:.@example.com',
    'mailto:a@example.com\r\nBcc:x@example.com', 'mailto:a@example.com?subject=x%0d%0ABcc:evil',
    'https://example.com/'.padEnd(301, 'a'),
  ])('拒绝 %s，非联系区块也不能绕过校验', link => {
    expect(isSafeLink(link)).toBe(false)
    const doc = createPortfolio()
    doc.blocks[0].link = link
    expect(isPortfolio(doc)).toBe(false)
  })
})

describe('图片引用', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

  it('区块与作品接受空值、三个内置引用和三种栅格图 data URL', () => {
    const doc = createPortfolio()
    for (const image of [
      '', 'hero', 'cabin', 'museum', png,
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==',
      'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
    ]) {
      doc.blocks[0].image = image
      doc.blocks[1].items[0].image = image
      expect(isPortfolio(doc)).toBe(true)
    }
  })

  it('拒绝外部地址、未知引用、SVG、伪造类型和损坏的 Base64', () => {
    for (const image of [
      null, { src: 'hero' }, 'other', 'https://example.com/photo.jpg', 'blob:photo',
      'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,PHN2Zy8+',
      'data:image/gif;base64,R0lGODlh', 'data:image/png;base64,', 'data:image/png,abc',
      png.replace('png', 'webp'), png.slice(0, -1), png.slice(0, -1) + '"',
    ]) {
      const doc = createPortfolio()
      expect(isPortfolio({ ...doc, blocks: [{ ...doc.blocks[0], image }] })).toBe(false)
      const works = doc.blocks[1]
      expect(isPortfolio({ ...doc, blocks: [{ ...works, items: [{ ...works.items[0], image }] }] })).toBe(false)
    }
  })

  it('2 MiB 上限计算完整字符串，包含类型和编码前缀', () => {
    const doc = createPortfolio()
    const limit = 2 * 1024 * 1024
    const image = png.slice(0, -4).padEnd(limit - 2, 'A')
    doc.blocks[0].image = image
    expect(isPortfolio(doc)).toBe(true)
    doc.blocks[0].image += 'AAAA'
    expect(isPortfolio(doc)).toBe(false)
  })
})
