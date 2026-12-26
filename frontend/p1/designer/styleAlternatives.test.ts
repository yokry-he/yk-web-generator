import { describe, expect, it } from 'vitest'
import { makeNode, createHistory } from './engine'
import { draftStyle, prepareStyle, readStyle, styleRequest, styleTargets } from './redesign'
import type { DesignDoc, Device } from './model'
import { layoutAlternatives, paletteAlternatives, styleAlternatives } from './styleAlternatives'
import { contrastRatio } from './layoutAuditDesign'

function sample(device: Device = 'desktop') {
  const group = makeNode('section')
  group.style.columns = 3
  group.children = [makeNode('heading'), makeNode('heading'), makeNode('heading')]
  group.tablet = { gap: 13 }
  const page = { id: 'page123', name: '内容页', nodes: [group] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  return { group, page, doc, targets: () => styleTargets(page, [group.id], device) }
}

describe('智能排版与三版派生', () => {
  it.each(['desktop', 'tablet', 'mobile'] as const)('%s 优化同类卡片列数，不覆盖配色、字重或其他断点', (device) => {
    const { group, targets, doc, page } = sample(device)
    group.style = { columns: 5, background: '#eeddaa', radius: 20 }
    group.children = Array.from({ length: 6 }, () => ({
      ...makeNode('section'), children: [makeNode('heading')],
    }))
    const scope = targets()
    const options = layoutAlternatives(scope)
    expect(options).toHaveLength(3)
    for (const option of options) {
      const rows = readStyle(option.json, scope)
      expect(rows[0].style.columns).toBe({ desktop: 3, tablet: 2, mobile: 1 }[device])
      for (const row of rows) for (const field of Object.keys(row.style))
        expect(['gap', 'padding', 'columns', 'fontSize', 'lineHeight']).toContain(field)
      const { command, draft } = prepareStyle(doc, page, scope, rows)
      const updated = draft.pages[0].nodes[0]
      expect(updated.style.background).toBe('#eeddaa')
      if (device !== 'tablet') expect(updated.tablet).toEqual(group.tablet)
      const history = createHistory(doc)
      history.dispatch(page.id, command)
      expect(history.doc).toEqual(draft)
      history.undo()
      expect(history.doc).toBe(doc)
    }
  })
  it('不把混排内容自动分栏，不重排锁定项、跨格或自定义轨道', () => {
    const { group, targets } = sample()
    group.style = {}
    group.children[0] = makeNode('text')
    const columns = () => layoutAlternatives(targets()).some((option) => option.json.includes('columns'))
    expect(columns()).toBe(false)
    group.style.columns = 2
    expect(columns()).toBe(false)
    group.style = {}
    group.children = [makeNode('section'), makeNode('section')]
    expect(columns()).toBe(true)
    group.children[0].locked = true
    expect(columns()).toBe(false)
    group.children[0].locked = false
    group.children[0].style.columnSpan = 2
    expect(columns()).toBe(false)
    group.children[0].style = {}
    group.style.track1 = 2
    expect(columns()).toBe(false)
  })
  it.each(['#171e2d', '#ffffff', '#7c7979'])('在 %s 上比较三版配色，文字与按钮校正对比度，允许部分采纳', (paper) => {
    const { group, doc, page, targets } = sample('mobile')
    group.mobile = { background: paper }
    group.children = [makeNode('heading'), makeNode('text'), makeNode('button')]
    const scope = targets()
    const options = paletteAlternatives(scope)
    expect(new Set(options.map((option) => option.json)).size).toBe(3)
    for (const { json, colors } of options) {
      const rows = readStyle(json, scope)
      expect(rows.map((row) => row.key)).toEqual(['L2', 'L3', 'L4'])
      const { draft } = prepareStyle(doc, page, scope, rows)
      for (const [index, node] of draft.pages[0].nodes[0].children.entries()) {
        const { color, background } = { ...scope.layers[index + 1].current, ...node.mobile }
        expect(colors).toContain(color)
        expect(contrastRatio(color!, background ?? paper)).toBeGreaterThanOrEqual(4.5)
        expect(Object.keys(node.mobile!).every((key) => ['color', 'background'].includes(key))).toBe(true)
      }
      const history = createHistory(doc)
      history.dispatch(page.id, prepareStyle(doc, page, scope, rows.slice(1)).command)
      expect(history.doc.pages[0].nodes[0].children[0]).toEqual(group.children[0])
      history.undo()
      expect(history.doc).toBe(doc)
    }
  })
  it('选区外的令牌底色仅供本机计算，图片、状态色、令牌和受保护图层不误改', () => {
    const { group, doc, page } = sample()
    group.tokenRefs = [{ field: 'background', tokenId: 'paper' }]
    doc.styleTokens = [{ id: 'paper', name: '底色', kind: 'color', value: '#111111' }]
    group.children = [makeNode('heading'), makeNode('button'), makeNode('text')]
    const [title, button, bound] = group.children
    const scope = () => styleTargets(page, group.children.map((item) => item.id), 'desktop', doc)
    button.style.hoverColor = '#111111'
    bound.tokenRefs = [{ field: 'color', tokenId: 'paper' }]
    const selected = scope()
    expect(styleRequest(selected, '配色')).not.toContain('#111111')
    for (const option of paletteAlternatives(selected)) {
      const rows = readStyle(option.json, selected)
      expect(rows.map((row) => row.key)).toEqual(['L1'])
      expect(contrastRatio(rows[0].style.color!, '#111111')).toBeGreaterThanOrEqual(4.5)
    }
    group.style.backgroundImage = 'hero'
    expect(paletteAlternatives(scope())).toEqual([])
    delete button.style.hoverColor
    expect(paletteAlternatives(scope())).toHaveLength(3)
    button.locked = true
    title.hidden = true
    expect(paletteAlternatives(scope())).toEqual([])
  })
  it.each(['desktop', 'tablet', 'mobile'] as const)('%s 不动文案或其他端覆盖，按组撤销', (device) => {
    const { targets, doc, page, group } = sample(device)
    const context = targets()
    const original = JSON.stringify(doc)
    const options = styleAlternatives(context, 'clean', '保留现有内容，极简，标题居中，单列')
    expect(new Set(options.map((option) => option.json)).size).toBe(3)
    const field = device === 'desktop' ? 'style' : device
    for (const option of options) {
      const { command, draft } = prepareStyle(doc, page, context, readStyle(option.json, context))
      const node = draft.pages[0].nodes[0]
      expect(node[field]!.columns).toBe(1)
      expect(node.children[0][field]!.textAlign).toBe('center')
      expect(node.children[0].text).toBe(group.children[0].text)
      if (field !== 'tablet') expect(node.tablet).toEqual({ gap: 13 })
      if (device !== 'desktop') expect(node.style).toEqual(group.style)
      const history = createHistory(doc)
      history.dispatch(page.id, command)
      expect(history.doc).toEqual(draft)
      history.undo()
      expect(history.doc).toBe(doc)
      expect(JSON.stringify(doc)).toBe(original)
    }
  })
  it('设备与最大列数是硬边界，非当前端要求不能暗改桌面', () => {
    const { targets, group } = sample('tablet')
    const invalid = '{"styles":[{"key":"L1","style":{"columns":3}}]}'
    expect(() => readStyle(invalid, targets())).toThrow(/列数/)
    expect(() => styleAlternatives(targets(), 'warm', '手机单列')).toThrow(/断点/)
    expect(() => styleAlternatives(targets(), 'warm', '三列')).toThrow(/列数/)
    expect(styleRequest(targets(), '自适应')).toContain('"maxColumns":2')
    expect(styleRequest(targets(), '自适应')).not.toContain(group.id)
    group.children[0].kind = 'text'
    expect(targets().layers[0].maxColumns).toBe(1)
    group.style.track1 = 2
    expect(targets().layers[0].allowed).not.toContain('columns')
    group.style = {}
    group.children[0].locked = true
    expect(targets().layers[0].allowed).not.toContain('columns')
  })
  it('导入派生只触碰原来的范围；过期、未审阅、受保护字段不能写入', () => {
    const { targets, group, page, doc } = sample('mobile')
    const context = targets()
    const base = '{"styles":[{"key":"L2","style":{"fontSize":26}}]}'
    const choices = styleAlternatives(context, 'bold', '', base)
    expect(choices).toHaveLength(3)
    const rows = choices.map(({ json }) => readStyle(json, context))
    for (const row of rows) expect(row.map(({ key }) => key)).toEqual(['L2'])
    expect(rows[0][0].style).toEqual({ fontSize: 26 })
    expect(() => prepareStyle(doc, page, context, [{ ...rows[0][0] }])).toThrow()
    group.children[0].locked = true
    expect(() => prepareStyle(doc, page, context, rows[1])).toThrow()
    expect(() => styleAlternatives(targets(), 'clean', '', base.replace('L2', 'L24'))).toThrow()
  })
  it('不补造重复提案，未知属性与越界字段整体拒绝', () => {
    const { group, targets } = sample()
    group.children = [makeNode('divider')]
    group.style = { freeLayout: true }
    const context = targets()
    const json = draftStyle(context, 'warm')
    expect(styleAlternatives(context, 'warm', '', json)).toHaveLength(1)
    expect(() => styleAlternatives(context, 'clean', '', '{"styles":[{"key":"L1","style":{"href":"x"}}]}')).toThrow()
  })
})
