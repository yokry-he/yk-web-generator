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

  it('拒绝只读、换页、快照失效、空选区和重复选中，不隐式扩大操作范围', () => {
    const { doc, node } = fixture()
    for (const link of [
      breakpointLink(doc, 'p', [node], true), breakpointLink(doc, 'other', [node], false),
      breakpointLink(doc, 'p', [{ ...node }], false), breakpointLink(doc, 'p', [], false),
      breakpointLink(doc, 'p', [node, node], false),
    ]) expect(linkCommand(link, 'desktop', ['mobile'], ['fontSize'])).toBeUndefined()
  })
})

function pair() {
  const { doc, node: title } = fixture()
  const body: DesignNode = {
    id: 'body', kind: 'text', text: '第二层', children: [],
    style: { fontSize: 18, color: '#ffffff', padding: 8 },
    mobile: { fontSize: 14, color: '#222222', padding: 0, opacity: 50 },
  }
  doc.pages[0].nodes.push(body)
  const link = () => breakpointLink(doc, 'p', [title, body], false)
  return { doc, title, body, link }
}

describe('三端联动 · 多选', () => {
  it('取共享字段交集，分别识别混合值、同值覆盖、默认与继承', () => {
    const { link } = pair()
    const { rows } = link()
    expect(rows.map((row) => row.field).sort()).toEqual(['color', 'fontSize', 'padding'])
    const size = rows.find((row) => row.field === 'fontSize')!
    expect(size.cells.desktop).toMatchObject({ mixed: true, value: undefined, from: '桌面基础' })
    expect(size.cells.tablet).toMatchObject({ mixed: true, from: '1/2 覆盖' })
    expect(size.members.map((item) => item.cells.tablet.value)).toEqual([36, 18])
    const color = rows.find((row) => row.field === 'color')!
    expect(color.cells.tablet).toMatchObject({ mixed: false, different: false, override: true })
    expect(rows.find((row) => row.field === 'padding')!.cells.mobile).toMatchObject({ value: 0, mixed: false })
    expect(linkCommand(link(), 'mobile', ['tablet'], ['opacity', 'wrap'])).toBeUndefined()
  })

  it('多字段取各自手机值，桌面与平板一次提交，未覆盖平板继续继承，单步撤销重做', () => {
    const { doc, title, body, link } = pair()
    const before = structuredClone(doc)
    const history = createHistory(doc)
    const command = linkCommand(link(), 'mobile', ['tablet', 'desktop'], ['fontSize', 'padding', 'padding'])!
    expect(command.commands).toHaveLength(2)
    history.dispatch('p', command)
    const [a, b] = history.doc.pages[0].nodes
    expect(a.style).toEqual({ ...title.style, fontSize: 28, padding: 0 })
    expect(b.style).toEqual({ ...body.style, fontSize: 14, padding: 0 })
    expect(a.tablet).toEqual({ ...title.tablet, fontSize: 28 })
    expect(b.tablet).toBeUndefined()
    expect(a.mobile).toEqual(title.mobile)
    expect(b.mobile).toEqual(body.mobile)
    expect(doc).toEqual(before)
    history.undo()
    expect(history.canUndo).toBe(false)
    expect(history.doc).toBe(doc)
    history.redo()
    expect(history.doc.pages[0].nodes).toEqual([a, b])
  })

  it('同一字段分层保护令牌，恢复时删除显式覆盖，底值和其他字段不变', () => {
    const { doc, title, body, link } = pair()
    doc.styleTokens = [{ id: 'size', name: '标题字号', kind: 'fontSize', value: 52 }]
    title.tokenRefs = [{ field: 'fontSize', tokenId: 'size' }]
    const size = link().rows.find((row) => row.field === 'fontSize')!
    expect(size.members[0].cells.desktop).toMatchObject({ value: 52, from: '令牌 · 标题字号' })
    const history = createHistory(doc)
    const command = linkCommand(link(), 'desktop', ['mobile'], ['fontSize'])!
    expect(command.commands).toHaveLength(1)
    history.dispatch('p', command)
    expect(history.doc.pages[0].nodes[0]).toBe(title)
    expect(history.doc.pages[0].nodes[1].mobile).toEqual({ ...body.mobile, fontSize: 18 })
    history.undo()
    history.dispatch('p', linkCommand(link(), 'inherit', ['mobile', 'tablet'], ['fontSize', 'color'])!)
    const [a, b] = history.doc.pages[0].nodes
    expect(a.tablet).toEqual({ marginTop: 8 })
    expect(a.mobile).toEqual({ padding: 0, gradientEnd: '', wrap: false, shadows: [] })
    expect(a.tokenRefs).toEqual(title.tokenRefs)
    expect(a.style.fontSize).toBe(48)
    expect(b.mobile).toEqual({ padding: 0, opacity: 50 })
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('嵌套自由布局、尺寸和分项间距受保护，不妨碍独立外观字段', () => {
    const { doc, title, body, link } = pair()
    const parent: DesignNode = {
      id: 'container', kind: 'section', text: '容器', style: {}, mobile: { freeLayout: true }, children: [title],
    }
    doc.pages[0].nodes = [parent, body]
    body.style.paddingLeft = 10
    for (const item of [title, body]) {
      item.style.widthMode = 'percent'
      item.mobile!.widthMode = 'fixed'
    }
    for (const source of ['inherit', 'desktop'] as const)
      expect(linkCommand(link(), source, ['mobile'], ['padding', 'widthMode'])).toBeUndefined()
    expect(linkCommand(link(), 'desktop', ['mobile'], ['color'])?.commands).toHaveLength(1)
    expect(breakpointLink(doc, 'p', [parent, title], false).issue).toBeTruthy()
    parent.locked = true
    expect(link().issue).toMatch(/锁定/)
    expect(linkCommand(link(), 'desktop', ['mobile'], ['color'])).toBeUndefined()
  })

  it('任一无效、过期、受保护或只读成员均阻止整批提交', () => {
    const { doc, title, body } = pair()
    for (const invalid of [
      breakpointLink(doc, 'p', [title, body], true),
      breakpointLink(doc, 'p', [title, { ...body }], false),
      breakpointLink(doc, 'p', [title, body, title], false),
      ...[{ locked: true }, { hidden: true }, { reusable: true }].map((extra) => {
        const protectedNode = { ...body, ...extra }
        const page = { ...doc.pages[0], nodes: [title, protectedNode] }
        return breakpointLink({ ...doc, pages: [page] }, 'p', page.nodes, false)
      }),
    ]) {
      expect(invalid.issue).toBeTruthy()
      expect(linkCommand(invalid, 'inherit', ['mobile'], ['fontSize'])).toBeUndefined()
    }
  })
})
