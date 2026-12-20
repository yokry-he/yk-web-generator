import { describe, expect, it } from 'vitest'
import { breakpointLink, linkCommand } from './breakpointLink'
import { createHistory } from './engine'
import { sourcesFor } from './instances'
import type { DesignDoc, DesignNode } from './model'

function fixture(changes: Partial<DesignNode> = {}) {
  const node: DesignNode = {
    id: 'title', kind: 'heading', text: '主标题', children: [],
    style: { fontSize: 48, color: '#ffffff', padding: 12, gradientEnd: '#abcdef', wrap: true },
    tablet: { fontSize: 36, color: '#FFFFFF', marginTop: 8 },
    mobile: { fontSize: 28, padding: 0, gradientEnd: '', wrap: false, shadows: [] },
    ...changes,
  }
  const doc: DesignDoc = { schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes: [node] }] }
  const link = () => breakpointLink(doc, 'p', [node], false, sourcesFor(doc))
  return { node, doc, link }
}

describe('三端联动样式', () => {
  it('小端各自继承桌面，等值覆盖、默认值和实际差异可区分', () => {
    const { link } = fixture()
    const { rows } = link()
    expect(rows.find((item) => item.field === 'color')?.cells.tablet).toMatchObject({ override: true, different: false })
    expect(rows.find((item) => item.field === 'marginTop')?.cells.mobile).toMatchObject({ from: '默认', value: undefined })
    expect(rows.find((item) => item.field === 'padding')?.cells.tablet).toMatchObject({ from: '继承桌面', value: 12 })
    expect(rows.find((item) => item.field === 'padding')?.cells.mobile).toMatchObject({ different: true, value: 0 })
    expect(linkCommand(link(), 'desktop', ['tablet', 'mobile'], ['color', 'marginTop'])).toBeUndefined()
    expect(linkCommand(link(), 'mobile', ['mobile'], ['fontSize'])).toBeUndefined()
    expect(linkCommand(link(), 'inherit', ['desktop'], ['fontSize'])).toBeUndefined()
  })

  it('多端多字段一次写入，保留未选覆盖与原稿，单步撤销重做', () => {
    const { doc, node, link } = fixture()
    const history = createHistory(doc)
    const command = linkCommand(link(), 'desktop', ['mobile', 'tablet'], ['fontSize', 'padding'])
    expect(command?.type).toBe('batch')
    history.dispatch('p', command!)
    const result = history.doc.pages[0].nodes[0]
    expect(result.mobile).toEqual({ ...node.mobile, fontSize: 48, padding: 12 })
    expect(result.tablet).toEqual({ ...node.tablet, fontSize: 48 })
    expect(node.mobile?.fontSize).toBe(28)
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc.pages[0].nodes[0]).toBe(result)
  })

  it('小端可反向同步，保留零值、空串、关闭和空数组，未覆盖的平板继续继承', () => {
    const { doc, link, node } = fixture()
    const history = createHistory(doc)
    const fields = ['fontSize', 'padding', 'gradientEnd', 'wrap', 'shadows'] as const
    history.dispatch('p', linkCommand(link(), 'mobile', ['tablet'], [...fields])!)
    expect(history.doc.pages[0].nodes[0].tablet).toEqual({ ...node.tablet, ...node.mobile })
    history.undo()
    history.dispatch('p', linkCommand(link(), 'mobile', ['tablet', 'desktop'], [...fields])!)
    expect(history.doc.pages[0].nodes[0].style).toEqual({ ...node.style, ...node.mobile })
    expect(history.doc.pages[0].nodes[0].tablet).toEqual({ ...node.tablet, fontSize: 28 })
  })

  it('恢复只删除所选字段，包括等值覆盖；数组按内容比较', () => {
    const shadow = { x: 1, y: 0, blur: 2, spread: 2, color: '#000000', opacity: 20, inset: false }
    const { doc, link } = fixture({
      style: { shadows: [shadow], gradientStops: [], shapePoints: [0, 0, 100, 0, 0, 100] },
      mobile: { shadows: [{ ...shadow }], gradientStops: [], shapePoints: [0, 0, 100, 0, 0, 100] },
    })
    const fields = ['shadows', 'shapePoints', 'gradientStops'] as const
    expect(linkCommand(link(), 'desktop', ['mobile'], [...fields])).toBeUndefined()
    const history = createHistory(doc)
    history.dispatch('p', linkCommand(link(), 'inherit', ['tablet', 'mobile'], [...fields, 'color'])!)
    expect(history.doc.pages[0].nodes[0].mobile).toEqual({})
    expect(history.doc.pages[0].nodes[0].tablet).toEqual({ fontSize: 36, marginTop: 8 })
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('令牌展示有效值，禁止固化或反写；清除小端覆盖恢复令牌，不动底值', () => {
    const { doc, node, link } = fixture({ tokenRefs: [{ field: 'fontSize', tokenId: 'size' }] })
    doc.styleTokens = [{ id: 'size', kind: 'fontSize', name: '大标题', value: 52 }]
    const row = link().rows.find((item) => item.field === 'fontSize')!
    expect(row.cells.desktop).toMatchObject({ from: '令牌 · 大标题', value: 52 })
    expect(linkCommand(link(), 'desktop', ['mobile'], ['fontSize'])).toBeUndefined()
    expect(linkCommand(link(), 'mobile', ['desktop', 'tablet'], ['fontSize'])).toBeUndefined()
    const history = createHistory(doc)
    history.dispatch('p', linkCommand(link(), 'inherit', ['mobile'], ['fontSize'])!)
    const next = history.doc.pages[0].nodes[0]
    expect(next.mobile).not.toHaveProperty('fontSize')
    expect(next.style).toEqual(node.style)
    expect(next.tokenRefs).toEqual(node.tokenRefs)
    expect(next.tablet).toEqual(node.tablet)
  })

  it.each([{ locked: true }, { hidden: true }, { reusable: true }])('本层及上级受保护：%o', (change) => {
    const { doc, node, link } = fixture(change)
    expect(linkCommand(link(), 'inherit', ['mobile'], ['fontSize'])).toBeUndefined()
    const { node: child } = fixture()
    doc.pages[0].nodes = [{ ...node, id: 'parent', kind: 'section', children: [child] }]
    const nested = breakpointLink(doc, 'p', [child], false)
    expect(nested.issue).toBeTruthy()
    expect(linkCommand(nested, 'desktop', ['mobile'], ['fontSize'])).toBeUndefined()
  })

  it('实例只读对照合并后的源和变体', () => {
    const { doc, link } = fixture({
      kind: 'instance', sourceId: 'source', variantId: 'variant', style: {}, mobile: { fontSize: 20 },
    })
    doc.pages[0].nodes.push({
      ...fixture().node, id: 'source', reusable: true,
      variants: [{ id: 'variant', name: '强调', style: { fontSize: 50 } }],
    })
    const cells = link().rows.find((row) => row.field === 'fontSize')!.cells
    expect(cells.desktop).toMatchObject({ from: '组件变体', value: 50 })
    expect(cells.mobile.value).toBe(20)
    expect(linkCommand(link(), 'inherit', ['mobile'], ['fontSize'])).toBeUndefined()
  })

  it('拒绝只读、换页、快照失效、空选区和多选，不隐式扩大操作范围', () => {
    const { doc, node } = fixture()
    for (const link of [
      breakpointLink(doc, 'p', [node], true), breakpointLink(doc, 'other', [node], false),
      breakpointLink(doc, 'p', [{ ...node }], false), breakpointLink(doc, 'p', [], false),
      breakpointLink(doc, 'p', [node, node], false),
    ]) expect(linkCommand(link, 'desktop', ['mobile'], ['fontSize'])).toBeUndefined()
  })
})
