import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeReference } from './referenceDesignLayout'
import { sampleReference } from './referenceDesignImage'
import { buildReference, localReferenceBlocks, referenceBlocks, referenceRequest } from './referenceDesign'
import { applyCommand, createHistory, makeNode } from './engine'
import { blankPage } from './pages'
import type { DesignDoc } from './model'

function fixture(pixel: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(100 * 100 * 4)
  for (let i = 0; i < 10000; i++) {
    const color = pixel(i % 100, Math.floor(i / 100))
    data.set([color >> 16, (color >> 8) & 255, color & 255, 255], i * 4)
  }
  return analyzeReference({ width: 100, height: 100, data })
}

const sample = fixture((x, y) => {
  if (y < 45) return 0x142653
  if (y < 50 || y >= 95 || x < 5 || x >= 95 || (x >= 35 && x < 40)) return 0xffffff
  return x < 35 ? 0xffab36 : 0x225523
})

describe('参考图本机采样与提案', () => {
  it('通栏拼色即使有文字也能分栏，保留无缝网格且不把渐变切成卡片', () => {
    const layout = fixture((x, y) => {
      if (y < 30) return 0x222222
      if (y > 45 && y < 51 && x > 10 && x < 60) return 0xffffff
      return x < 35 ? 0x113355 : 0xf6ce66
    })
    expect(layout.bands).toHaveLength(2)
    expect(layout.bands[1]).toMatchObject({ padding: 0, gap: 0, columns: [
      { width: 35, background: '#113355' }, { width: 65, background: '#f6ce66' },
    ] })
    const page = blankPage('首页')
    const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
    const regions = layout.bands.map((band) => ({ ...band, texts: band.columns.map(() => '标题') }))
    const { pages } = buildReference(localReferenceBlocks(regions), regions, 1, doc, page, [], regions)
    const row = pages[0].nodes[1]
    expect(row.style.padding).toBe(0)
    const grid = row.children[0]
    expect(grid.style).toMatchObject({ gap: 0, columns: 2, track1: 35, track2: 65 })
    expect(grid.mobile).toMatchObject({ gap: 0, columns: 1 })
    expect(grid.children.map((card) => [card.style.radius, card.children[0].style.color]))
      .toEqual([[0, '#ffffff'], [0, '#000000']])
    expect(fixture((x) => x * 0x020202).bands[0].columns).toHaveLength(1)
  })

  it('横幅和非等宽卡片保留主色、列宽与边距', () => {
    expect(sample.palette[0]).toBe('#142653')
    expect(sample.bands).toHaveLength(2)
    expect(sample.bands[0].background).toBe('#142653')
    expect(sample.bands[1]).toEqual({
      height: 55, background: '#ffffff', gap: 5, padding: 5,
      columns: [{ width: 30, background: '#ffab36' }, { width: 55, background: '#225523' }],
    })
  })

  it('同色底按横向留白分区，忽略字符窄缝和零散像素', () => {
    const layout = fixture((x, y) => {
      if (y === 0 && x === 30) return 0
      if (y < 10 || y >= 90 || (y >= 40 && y < 60)) return 0xf8f8f8
      if (x < 6 || x >= 94 || x === 21 || (y >= 60 && x >= 44 && x < 56)) return 0xf8f8f8
      return 0x015040
    })
    expect(layout.bands.map(({ columns }) => columns.length)).toEqual([1, 2])
    expect(layout.bands[0].height).toBe(50)
    expect(fixture(() => 0xffdd66)).toMatchObject({ palette: ['#ffdd66'], bands: [{ height: 100 }] })
    expect(fixture((_, y) => y % 10 < 5 ? 0 : 0xffffff).bands.length).toBe(8)
  })

  it('仅摘要进入请求，排除像素、原始尺寸、路径、文件名、EXIF、URL 与项目字段', () => {
    const contaminated = {
      ...sample, pixels: [122, 123, 124], src: 'data:image/png;base64,SECRET',
      path: '/Users/example/private.jpg', name: '内部项目', exif: { GPS: 123456 }, url: 'https://example.test',
      palette: [...sample.palette, 'blob:uuid'], width: 7891,
      bands: sample.bands.map((band) => ({ ...band, name: 'secret', columns: band.columns.map((column) =>
        ({ ...column, file: 'file:///tmp/original.png' })) })),
    }
    const prompt = referenceRequest(contaminated)
    expect(prompt).toBe(referenceRequest(sample))
    expect(prompt).toContain('"widths":[30,55]')
    expect(prompt).not.toMatch(/pixels?|122|base64|data:|blob:|https?:|file:|EXIF|GPS|7891|\.jpg|\.png|内部项目|secret|\/Users/i)
  })

  it('预览不写原稿，生成原生网格和可编辑文字，整批仅需一次撤销', () => {
    const page = blankPage('首页')
    const title = makeNode('heading')
    page.nodes = [{ ...makeNode('section'), children: [title] }, makeNode('text')]
    const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
    const { pages, command } = buildReference(localReferenceBlocks(sample.bands), sample.bands, 1, doc, page, [title.id])
    const history = createHistory(doc)
    expect(page.nodes).toHaveLength(2)
    expect(history.canUndo).toBe(false)
    history.dispatch(page.id, command)
    const inserted = history.doc.pages[0].nodes.slice(1, 3)
    expect(inserted).toEqual(pages[0].nodes)
    expect(inserted[0].style.background).toBe('#142653')
    expect(inserted[0].style.backgroundImage).toBeUndefined()
    const grid = inserted[1].children.at(-1)!
    expect(grid.style).toMatchObject({ columns: 2, track1: 30, track2: 55 })
    expect(grid.mobile?.columns).toBe(1)
    const heading = inserted[0].children.find((node) => node.kind === 'heading')!
    const edited = applyCommand(history.doc, page.id, { type: 'patch', id: heading.id, patch: { text: '改后标题' } })
    expect(JSON.stringify(edited)).toContain('改后标题')
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc.pages[0].nodes).toHaveLength(4)
  })

  it('拒绝空白、跨页、新增字段及包含链接的模型内容', () => {
    const hero = { kind: 'hero', title: '展览', description: '作品集' }
    const page = { name: '首页', blocks: [hero] }
    expect(referenceBlocks(JSON.stringify({ pages: [page] }))).toEqual([hero])
    for (const pages of [[], [page, page], [{ ...page, src: 'raw' }],
      [{ ...page, blocks: [{ ...hero, title: 'https://example.test' }] }]])
      expect(() => referenceBlocks(JSON.stringify({ pages }))).toThrow()
  })
})

describe('解码边界', () => {
  afterEach(() => vi.unstubAllGlobals())
  const read = (file: File) => sampleReference(file, new AbortController().signal)
  const fromHex = (type: string, hex: string) =>
    new File([Uint8Array.from(Buffer.from(hex.replaceAll(' ', ''), 'hex'))], 'test', { type: 'image/' + type })
  const png = '89504e470d0a1a0a 0000000d49484452 '
  const webp = '52494646 1e000000 57454250 56503858 0a000000 '
  it('空文件、超限文件、伪造 MIME 和截断数据不解码', async () => {
    const decode = vi.fn()
    vi.stubGlobal('createImageBitmap', decode)
    const big = { type: 'image/png', size: 12 * 1024 * 1024 + 1, arrayBuffer: vi.fn() }
    await expect(read(big as unknown as File)).rejects.toThrow(/12 MiB/)
    expect(big.arrayBuffer).not.toHaveBeenCalled()
    for (const file of [fromHex('jpeg', ''), fromHex('gif', '00'), fromHex('jpeg', png),
      fromHex('png', png), fromHex('webp', webp), fromHex('jpeg', 'ffd8ffe1ffff000000000000')])
      await expect(read(file)).rejects.toThrow(/格式/)
    expect(decode).not.toHaveBeenCalled()
  })

  it('在解码前拒绝超大 PNG、跳过 EXIF 缩略图后的渐进 JPEG 和伪造小画布的 WebP', async () => {
    const decode = vi.fn()
    vi.stubGlobal('createImageBitmap', decode)
    const frame = '56503820 0a000000 0000009d012a 0120 1000'
    const combined = webp.replace('1e000000', '28000000') + '00000000 010000 010000 ' + frame
    for (const file of [
      fromHex('png', png + '00001000 00001000 080600000000000000'),
      fromHex('jpeg', 'ffd8 ffe1 0008 ffc000010001 ffc2 000b 08 2001 0100 01011100'),
      fromHex('webp', combined),
      fromHex('webp', '52494646 12000000 57454250 5650384c 05000000 2fffffff0f00'),
    ]) await expect(read(file)).rejects.toThrow(/尺寸/)
    expect(decode).not.toHaveBeenCalled()
  })

  it('拒绝 APNG、动画 WebP 及伪造画布', async () => {
    const decode = vi.fn()
    vi.stubGlobal('createImageBitmap', decode)
    await expect(read(fromHex('png', png + '00000002 00000002 080600000000000000 00000000 6163544c 00000000')))
      .rejects.toThrow(/动图/)
    await expect(read(fromHex('webp', webp + '02000000 000000 000000 414e494d 00000000'))).rejects.toThrow(/动图/)
    await expect(read(fromHex('webp', webp + '00000000 000000 000000 00000000 00000000'))).rejects.toThrow(/格式/)
    expect(decode).not.toHaveBeenCalled()
  })

  it('解码器输出与声明不符仍释放位图', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 100, height: 200, close }))
    await expect(read(fromHex('jpeg', 'ffd8 ffc0 000b 08 0100 0100 01011100'))).rejects.toThrow(/格式/)
    expect(close).toHaveBeenCalledOnce()
  })
})
