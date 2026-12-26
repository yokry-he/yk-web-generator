import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyCommand, createHistory, makeNode } from './engine'
import { blankPage } from './pages'
import type { DesignDoc } from './model'
import { buildReference, localReferenceBlocks } from './referenceDesign'
import { detectReference, localDetector, placeText } from './referenceDesignOcr'
import { adjustHeight, columnBounds, heightLimit, mergeRegion, readVision, regionsFrom, resizeRegion,
  splitRegion, validateTranscripts, visionExample } from './referenceDesignRegions'

const bands = [1, 2].map((count) => ({
  background: '#efefef', padding: 5, gap: 2, height: 50,
  columns: Array.from({ length: count }, () => ({ width: 1, background: '#ffffff' })),
}))
const line = (rawValue: string, x: number, y: number) => ({ rawValue, boundingBox: { x, y, width: 10, height: 5 } })

describe('本机文字定位与释放', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  it('构造器不可用时不假设有本机 OCR', () => {
    vi.stubGlobal('TextDetector', class { constructor() { throw Error() } })
    expect(localDetector()).toBeUndefined()
  })
  it('原图框选与文字定位共用非等宽间隙，同行轻微错位按从左至右合成', () => {
    const region = { ...regionsFrom(bands)[1], gap: 20, columns: [
      { width: 20, background: '#000000' }, { width: 80, background: '#ffffff' },
    ] }
    expect(columnBounds(region)).toEqual([{ left: 5, width: 14 }, { left: 39, width: 56 }])
    const result = placeText([region], [line('右片段', 66, 10), line('左片段', 40, 11),
      line('左栏', 21, 10), line('下一行', 40, 17)], 100, 100)
    expect(result[0].texts).toEqual(['左栏', '左片段 右片段\n下一行'])
  })
  it('按分区和列权重定位，按行排序且忽略越界结果', () => {
    const regions = readVision(visionExample, bands)
    const placed = placeText(regions, [line('右', 80, 80), line('正文', 10, 22), line('标题', 20, 1),
      line('左', 50, 43), line('界外', 110, 40), line('片段', 40, 22)], 100, 100)
    expect(placed.map((r) => r.texts)).toEqual([['标题\n正文 片段'], ['左', '右']])
    expect(() => placeText(regions, [], 100, 100)).toThrow(/未识别/)
  })
  it('超时关闭位图，不等待底层检测返回', async () => {
    vi.useFakeTimers()
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close }))
    const detector = { detect: () => new Promise<never>(() => {}) }
    const work = detectReference(new File([], 'a'), detector, regionsFrom(bands), new AbortController().signal)
    const result = expect(work).rejects.toThrow(/超时/)
    await vi.advanceTimersByTimeAsync(15001)
    await result
    expect(close).toHaveBeenCalledOnce()
  })
})

describe('视觉结果与编辑边界', () => {
  it('长截图统一缩放，空白布局没有示例层，锁定图层不参与修改', () => {
    const page = blankPage('首页')
    const locked = { ...makeNode('section'), locked: true }
    page.nodes = [locked]
    const regions = adjustHeight(regionsFrom(bands), 0, 20)
    const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
    const { pages, command } = buildReference(localReferenceBlocks(regions), regions, 3, doc, page, [locked.id], regions)
    expect(applyCommand(doc, page.id, command).pages[0].nodes).toEqual([locked, ...pages[0].nodes])
    expect(page.nodes).toEqual([locked])
    const [hero, row] = pages[0].nodes
    expect([hero.style.minHeight, row.style.minHeight]).toEqual([200, 800])
    expect(hero.children).toEqual([])
    expect(row.children[0].children.map((card) => card.children)).toEqual([[], []])
    expect(JSON.stringify(command)).not.toMatch(/精选作品|作品系列|构思与草图/)
  })

  it('高度精确合计 100%，末区调高只移动上边界，不改原文与无关分区', () => {
    const regions = readVision(JSON.stringify({ regions: ['甲', '乙', '丙'].map((text) => ({
      columns: [{ text }],
    })) }), bands)
    expect(regions.map((r) => r.height)).toEqual([33, 34, 33])
    expect(heightLimit(regions, 2)).toBe(66)
    const adjusted = adjustHeight(regions, 2, 66)
    expect(adjusted.map((r) => r.height)).toEqual([33, 1, 66])
    expect(adjusted[0]).toBe(regions[0])
    expect(adjusted.map((r) => r.texts)).toEqual([['甲'], ['乙'], ['丙']])
    expect(regions[2].height).toBe(33)
    expect(adjustHeight(regions, 0, 30).map((r) => r.height)).toEqual([30, 37, 33])
    for (const height of [0, 1.5, NaN, 67]) expect(() => adjustHeight(regions, 2, height)).toThrow()
  })

  it('缩列、拆分和合并不会吞掉转录文字或修改原件', () => {
    const regions = readVision(visionExample, bands)
    const reduced = resizeRegion(regions[1], 1)
    expect(reduced.texts).toEqual(['街景\n建筑'])
    expect(regions[1].texts).toEqual(['街景', '建筑'])
    expect(mergeRegion(splitRegion(regions, 1), 1)).toEqual(regions)
    expect(() => resizeRegion(reduced, 7)).toThrow()
    expect(() => validateTranscripts([{ ...reduced, texts: ['正文\n'.repeat(17)] }])).toThrow(/16 行/)
  })
  it.each([
    '{"regions":[]}', '{"regions":[{"columns":[]}]}',
    '{"regions":[{"columns":[{"text":"注入","href":"x"}]}]}',
    '{"regions":[{"columns":[{"text":"{{brand}}"}]}]}',
    '{"regions":[{"columns":[{"text":"<script>"}]}]}',
    '{"regions":[{"columns":[{"text":"首值","text":"末值"}]}]}',
    '{"regions":[{"columns":[{"text":"标题","width":101}]}]}',
    '{"regions":[{"height":0,"columns":[{"text":"标题"}]}]}',
    '{"regions":[{"background":"url(test)","columns":[{"text":"标题"}]}]}',
  ])('拒绝越界或不可信结构 %s', (raw) => {
    expect(() => readVision(raw, bands)).toThrow()
  })
  it('文字和网格还原为可编辑原生层，无示例残留，整批可撤销', () => {
    const page = blankPage('首页')
    const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
    const regions = readVision(visionExample, bands)
    const { pages, command } = buildReference(localReferenceBlocks(regions), regions, 1, doc, page, [], regions)
    const history = createHistory(doc)
    history.dispatch(page.id, command)
    const [top, grid] = history.doc.pages[0].nodes
    expect(pages[0].nodes).toEqual(history.doc.pages[0].nodes)
    expect(top.children.map((c) => [c.kind, c.text])).toEqual([['heading', '城市漫步'], ['text', '夏日摄影展']])
    expect(grid.children[0].style).toMatchObject({ columns: 2, track1: 60, track2: 40 })
    expect(JSON.stringify(command)).not.toMatch(/精选作品|作品系列|构思与草图/)
    const edited = applyCommand(history.doc, page.id, { type: 'patch', id: top.children[0].id, patch: { text: '新展览' } })
    expect(edited.pages[0].nodes[0].children[0].text).toBe('新展览')
    history.undo()
    expect(history.doc).toEqual(doc)
    expect(history.canUndo).toBe(false)
  })
})
