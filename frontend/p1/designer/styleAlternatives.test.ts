import { describe, expect, it } from 'vitest'
import { makeNode, createHistory } from './engine'
import { draftStyle, prepareStyle, readStyle, styleRequest, styleTargets } from './redesign'
import type { DesignDoc, Device } from './model'
import { styleAlternatives } from './styleAlternatives'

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
