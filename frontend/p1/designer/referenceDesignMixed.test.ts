import { describe, expect, it } from 'vitest'
import { createHistory, applyCommand } from './engine'
import type { DesignDoc } from './model'
import { blankPage } from './pages'
import { analyzeReference } from './referenceDesignLayout'
import { mergeRegion, regionsFrom, resizeRegion, splitRegion, transcribe } from './referenceDesignRegions'
import { buildReference, localReferenceBlocks, referenceRequest } from './referenceDesign'

function mixed(threeAcross = false) {
  const width = 256, height = 180
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  function rect(x: number, y: number, w: number, h: number, color: number) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++)
      data.set([color, color, color, 255], (j * width + i) * 4)
  }
  rect(10, 6, 152, 90, 210)
  rect(164, 6, 82, 90, 110)
  if (threeAcross) rect(202, 6, 2, 90, 255)
  rect(18, 12, 136, 48, 48)
  for (let i = 20; i < 120; i += 5) {
    rect(i, 66, 3, 8, 10)
    rect(i, 82, 3, 4, 10)
  }
  rect(10, 99, 60, 75, 180)
  rect(72, 99, 80, 75, 160)
  rect(154, 99, 92, 75, 140)
  return analyzeReference({ width, height, data })
}

describe('混排卡片与图文校对', () => {
  it('窄沟槽与多排非等宽列，卡片内图片、标题与正文不另切分区', () => {
    const { bands } = mixed()
    expect(bands.map(row => row.columns.map(column => column.width))).toEqual([[59, 32], [23, 31, 36]])
    expect(bands[0].columns[0]).toMatchObject({
      background: '#d2d2d2', images: [{ after: 0, height: 206 }],
      lines: [{ role: 'heading' }, { role: 'text' }],
    })
    expect(bands[1].columns.every(column => !column.images)).toBe(true)
    expect(mixed(true).bands.map(row => row.columns.length)).toEqual([3, 3])
  })

  it('指定切点保留行样式和配图，不改原稿；合并和缩列按阅读顺序平移图片', () => {
    const [row] = regionsFrom(mixed().bands)
    const first = transcribe({ ...row, height: 100 }, 0, '山海\n正文')
    const parts = splitRegion([first], 0, 65)
    expect(parts.map(r => r.height)).toEqual([65, 35])
    expect(parts.map(r => r.texts[0])).toEqual(['山海', '正文'])
    expect(parts[1].columns[0].lines?.[0].role).toBe('text')
    expect(mergeRegion(parts, 0)[0]).toEqual(first)
    const twice = mergeRegion([first, first], 0)[0]
    expect(twice.columns[0].images?.map(image => image.after)).toEqual([0, 2])
    expect(first.columns[0].images).toHaveLength(1)
    const right = { ...first, columns: first.columns.slice().reverse(), texts: first.texts.slice().reverse() }
    const reduced = resizeRegion(transcribe(right, 0, '前言'), 1)
    expect(reduced.columns[0].images?.[0].after).toBe(1)
    expect(mergeRegion([reduced, first], 0)[0].columns.map(c => c.width)).toEqual([59, 32])
    for (const cut of [0, 100, NaN, 3.5]) expect(() => splitRegion([first], 0, cut)).toThrow()
  })

  it('手动转录没有估测行样式时，下区正文不升级为标题，保留空行和空格', () => {
    const row = transcribe({ ...regionsFrom(mixed().bands)[1], height: 100 }, 0, '甲\n\n  乙')
    const parts = splitRegion([row], 0, 50)
    expect(parts[1].columns[0].lines?.[0].role).toBe('text')
    expect(mergeRegion(parts, 0)[0].texts).toEqual(row.texts)
  })

  it('图文按校对位置原生插入，不携带素材或转录摘要，可单独编辑、整批撤销重做', () => {
    const layout = mixed()
    const row = transcribe(regionsFrom(layout.bands)[0], 0, '文案甲\n文案乙')
    row.columns[0].images = [{ after: 1, height: 270 }]
    expect(referenceRequest({ ...layout, bands: [row] })).not.toMatch(/文案|images|270/)
    const page = blankPage('页面')
    const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
    const history = createHistory(doc)
    const { command, pages } = buildReference(localReferenceBlocks([row]), [row], 1, doc, page, [], [row])
    history.dispatch(page.id, command)
    const grid = history.doc.pages[0].nodes[0].children[0]
    expect(grid.style).toMatchObject({ track1: 59, track2: 32 })
    expect(grid.mobile?.columns).toBe(1)
    const layers = grid.children[0].children
    expect(layers.map(node => node.kind)).toEqual(['heading', 'image', 'text'])
    expect(layers[1].asset).toBeUndefined()
    expect(layers[1].style.heightPx).toBe(270)
    const edited = applyCommand(history.doc, page.id, { type: 'patch', id: layers[1].id, patch: { text: '封面图' } })
    expect(JSON.stringify(edited)).toContain('封面图')
    history.undo()
    expect(history.doc).toBe(doc)
    history.redo()
    expect(history.doc.pages[0].nodes).toEqual(pages[0].nodes)
  })
})
