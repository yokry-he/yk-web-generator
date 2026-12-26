import { describe, expect, it } from 'vitest'
import { applyCommand, createHistory } from './engine'
import type { DesignDoc } from './model'
import { blankPage } from './pages'
import { buildReference, localReferenceBlocks, referenceRequest } from './referenceDesign'
import { analyzeReference } from './referenceDesignLayout'
import { placeText } from './referenceDesignOcr'
import { lineAt, mergeRegion, readVision, regionsFrom, resizeRegion, splitRegion, transcribe } from './referenceDesignRegions'

function sample(width: number, height: number, pixel: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const rgb = pixel(x, y)
    data.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], (y * width + x) * 4)
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData
}

const source = analyzeReference(sample(220, 180, (x, y) => {
  if (y >= 88) return x < (y < 130 ? 55 : 132) ? 0x772266 : 0xeeccee
  if (x % 5 < 3) {
    if (y >= 14 && y < 17 && x >= 90 && x < 130) return 0xffbb55
    if (y >= 30 && y < 40 && x >= 60 && x < 160) return 0xffffff
    if (y >= 53 && y < 57 && x >= 70 && x < 150) return 0xcceeee
  }
  return 0x102040
}))
const payload = JSON.stringify({ regions: [
  { height: 40, columns: [{ text: '展览预告\n山林之间', lines: [
    { role: 'text', weight: 500, fontSize: 15 }, { role: 'heading', fontSize: 56, textAlign: 'center' },
  ] }] },
  { height: 60, padding: 3, gap: 4, columns: [
    { width: 3, text: '摄影与建筑', lines: [{ role: 'text', color: '#cc8844' }] },
    { width: 2, justify: 'end', text: '查看展讯', lines: [{ role: 'button', background: '#103366', textAlign: 'right' }] },
  ] },
] })

describe('参考图多分区与原生行样式', () => {
  it('同底色的眉题、标题和说明不被行间距切开，后两排按变动的列界拆开', () => {
    expect(source.bands.map((band) => band.columns.length)).toEqual([1, 2, 2])
    expect(source.bands.slice(1).map((band) => band.columns[0].width)).toEqual([25, 60])
    expect(source.bands[0].columns[0].lines).toMatchObject([
      { role: 'text', fontSize: 15, color: '#ffbb55' },
      { role: 'heading', fontSize: 50, color: '#ffffff', textAlign: 'center' },
      { role: 'text', fontSize: 20, color: '#cceeee' },
    ])
    const draft = transcribe(regionsFrom(source.bands)[0], 0, '预告\n展览\n说明')
    expect(lineAt(draft, 0, 1)).toMatchObject({ role: 'heading', fontSize: 50 })
  })

  it('跨列 OCR 使用局部对齐、原图宽度与缩略图前景色，同行按位置拼合', () => {
    const regions = regionsFrom([{ height: 100, background: '#ffffff', padding: 0, gap: 0,
      columns: [{ width: 40, background: '#ffffff' }, { width: 60, background: '#111111' }] }])
    const image = sample(110, 60, (x, y) => x < 44 ? 0xffffff : y < 10 ? 0x88ccff : 0x111111)
    const box = (rawValue: string, x: number, y: number, width: number, height: number) =>
      ({ rawValue, boundingBox: { x, y, width, height } })
    const [placed] = placeText(regions, [
      box('标题', 120, 120, 200, 48), box('右栏', 880, 20, 180, 20),
      box('首行', 230, 41, 90, 15), box('小字', 120, 40, 85, 16),
    ], 1100, 600, image)
    expect(placed.texts).toEqual(['小字 首行\n标题', '右栏'])
    expect(placed.columns[1].justify).toBe('start')
    expect(lineAt(placed, 0, 0)).toMatchObject({ role: 'text', weight: 400, fontSize: 16 })
    expect(lineAt(placed, 0, 1)).toMatchObject({ role: 'heading', fontSize: 48, textAlign: 'center' })
    expect(lineAt(placed, 1, 0)).toMatchObject({ role: 'text', color: '#88ccff', textAlign: 'right' })
    expect(referenceRequest({ palette: [], bands: [placed] })).toBe(referenceRequest({ palette: [], bands: regions }))
  })

  it('插行、删除、缩列、合并保留样式与原文对应，拆分不复制旧样式', () => {
    const regions = readVision(payload, source.bands)
    const inserted = transcribe(regions[0], 0, '展览预告\n新行\n山林之间')
    expect(lineAt(inserted, 0, 2).fontSize).toBe(56)
    expect(transcribe(inserted, 0, regions[0].texts[0])).toEqual(regions[0])
    const reduced = resizeRegion(regions[1], 1)
    const [merged] = mergeRegion([regions[0], reduced], 0)
    expect(merged.texts).toEqual(['展览预告\n山林之间\n摄影与建筑\n查看展讯'])
    expect(merged.columns[0].lines?.map((line) => line.role)).toEqual(['text', 'heading', 'text', 'button'])
    expect(splitRegion([merged], 0)[1].columns[0].lines).toBeUndefined()
    expect(regions[1].texts).toEqual(['摄影与建筑', '查看展讯'])
  })

  it('预览与应用共用真实容器、网格、文字和无链接按钮，支持编辑和整批撤销', () => {
    const regions = readVision(payload, source.bands)
    const page = blankPage('首页')
    const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
    const draft = buildReference(localReferenceBlocks(regions), regions, 1, doc, page, [], regions)
    const history = createHistory(doc)
    history.dispatch(page.id, draft.command)
    const [hero, row] = history.doc.pages[0].nodes
    expect(history.doc.pages[0].nodes).toEqual(draft.pages[0].nodes)
    expect(hero.text).toBe('山林之间')
    expect(hero.children[0]).toMatchObject({ kind: 'text', style: { fontSize: 15, weight: 500 } })
    expect(hero.children[1]).toMatchObject({ kind: 'heading', style: { fontSize: 56, textAlign: 'center' }, mobile: { fontSize: 28 } })
    expect(row.style.padding).toBe(33)
    const grid = row.children[0]
    expect(grid.style).toMatchObject({ columns: 2, track1: 3, track2: 2, gap: 44 })
    expect(grid.mobile).toMatchObject({ columns: 1, gap: 12 })
    expect(grid.children[1].style.justify).toBe('end')
    const action = grid.children[1].children[0]
    expect(action).toMatchObject({ kind: 'button', style: { self: 'end', background: '#103366', color: '#ffffff' } })
    expect(action.href).toBeUndefined()
    const edited = applyCommand(history.doc, page.id, { type: 'patch', id: action.id, patch: { text: '编辑展讯' } })
    expect(JSON.stringify(edited)).toContain('编辑展讯')
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it.each(['"role":"image"', '"role":"button","href":"#"', '"color":"url(x)"', '"weight":900',
    '"fontSize":9', '"fontSize":28,"fontSize":34', '"textAlign":"start"', '"background":"#ffffff"'])(
    '拒绝非白名单行样式 %s', (fields) => {
      expect(() => readVision('{"regions":[{"columns":[{"text":"字","lines":[{' + fields + '}]}]}]}', source.bands)).toThrow()
    })
  it('拒绝超限间距及错位样式', () => {
    expect(() => readVision(payload.replace('"gap":4', '"gap":25'), source.bands)).toThrow(/列距/)
    expect(() => readVision(payload.replace('"end"', '"stretch"'), source.bands)).toThrow(/纵向/)
    expect(() => readVision(payload.replace('查看展讯', ''), source.bands)).toThrow(/lines/)
  })
  it('增加列数后收紧间隔，重新分配仍保留无缝拼色', () => {
    const row = readVision(payload, source.bands)[1]
    expect(resizeRegion({ ...row, padding: 18, gap: 18 }, 6).gap).toBe(10)
    expect(resizeRegion({ ...row, gap: 0 }, 3).gap).toBe(0)
  })
})
