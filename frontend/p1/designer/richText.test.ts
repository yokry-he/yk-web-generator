// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { planDelivery } from '../delivery/manifest'
import { makeProject } from '../studio'
import CanvasSurface from './CanvasSurface.vue'
import InspectorText from './InspectorText.vue'
import { exportComponent, parseComponent, planComponentImport } from './componentFile'
import { createHistory, makeNode, validateDesign } from './engine'
import { makeInstance, projectInstance, resolveInstance } from './instances'
import type { DesignDoc, DesignNode, NodePatch, TextRun } from './model'
import { maxTextRuns, wholeRange } from './richText'
import { commonStyle, formatRuns } from './textFormatting'

enableAutoUnmount(afterEach)
const text = '𠮷{{x}}你{{y}}'
const runs: TextRun[] = [
  { start: 0, end: 2, style: { fontFamily: 'fangsong', fontSize: 12.5, color: '#abcdef' } },
  { start: 2, end: 7, style: { background: '#000000', weight: 700, fontStyle: 'italic', textDecoration: 'underline' } },
  { start: 8, end: 13, style: { fontFamily: 'kai' } },
]
function fixture() {
  const node: DesignNode = { ...makeNode('heading'), text, textRuns: structuredClone(runs), reusable: true }
  const page = { id: 'home', name: '首页', nodes: [node] }
  const variables = [{ key: 'x', value: '<b>品牌</b>' }, { key: 'y', value: '好' }]
  const doc: DesignDoc = { schemaVersion: 2, pages: [page], variables }
  return { node, page, doc, variables }
}

describe('局部文字样式', () => {
  it('原子选区不拆开代理对和多个变量，跨段修改保留其他属性，同值合并，清除后不留空样式', () => {
    expect(wholeRange(text, 1, 5)).toEqual({ start: 0, end: 7 })
    expect(wholeRange(text, 5, 10)).toEqual({ start: 2, end: 13 })
    const all = { start: 0, end: 10 }
    const middle = { start: 2, end: 5 }
    const original = formatRuns([], all, { weight: 700 })
    const mixed = formatRuns(original, middle, { color: '#00ff00' })
    expect(mixed).toHaveLength(3)
    expect(commonStyle(mixed, all)).toEqual({ weight: 700 })
    expect(commonStyle(mixed, middle)).toEqual({ weight: 700, color: '#00ff00' })
    expect(formatRuns(mixed, middle, { color: undefined })).toEqual(original)
    expect(formatRuns(mixed, middle, null)).toEqual([
      { start: 0, end: 2, style: { weight: 700 } }, { start: 5, end: 10, style: { weight: 700 } },
    ])
    expect(formatRuns(mixed, all, null)).toEqual([])
  })
  it('严格限制原文范围、数量、节点类型及片段字段，拒绝脚本、外源字体和访问器', () => {
    const { node, doc } = fixture()
    validateDesign(doc)
    const bad = (style: unknown) => [{ start: 0, end: 2, style }]
    const range = (start: number, end: number) => [{ start, end, style: { weight: 500 } }]
    for (const invalid of [
      [], null, [runs[0], runs[0]], [runs[2], runs[0]], new Array(1),
      range(0, 1), range(1, 2), range(2, 6), range(8, 14), range(-1, 2), range(2, 2), range(0.1, 2),
      [runs[0], runs[1], { ...runs[2], start: 9 }],
      bad({}), bad({ weight: 900 }), bad({ fontFamily: 'url(x)' }), bad({ width: 1 }), bad({ color: 'red' }),
      bad({ fontSize: 129 }), bad({ textDecoration: 'blink' }), bad({ fontStyle: 'oblique' }),
      [{ ...runs[0], href: 'javascript:void(0)' }], bad(Object.defineProperty({}, 'color', { get: () => '#ffffff' })),
    ]) {
      Object.assign(node, { textRuns: invalid })
      expect(() => validateDesign(doc)).toThrow()
    }
    node.text = '字'.repeat(maxTextRuns + 1)
    node.textRuns = Array.from({ length: maxTextRuns + 1 }, (_, i) => ({ start: i, end: i + 1, style: { weight: 500 } }))
    expect(() => validateDesign(doc)).toThrow()
    node.textRuns.pop()
    validateDesign(doc)
    node.kind = 'image'
    expect(() => validateDesign(doc)).toThrow()
  })
  it('画布、预览、交付均仅输出文本；变量变长不移动后续片段，编辑显示原文', async () => {
    const { doc, node, variables } = fixture()
    const source = makeProject('文字', 1, 'form')
    source.design = doc
    const page = planDelivery(source).site.design.pages[0]
    expect(page.nodes[0].textRuns).toEqual(runs)
    const canvas = mount(CanvasSurface, { props: { page, device: 'desktop', assets: {}, variables, preview: false, selectedId: node.id } })
    const pieces = () => canvas.findAll<HTMLElement>('.yk-canvas-run')
    expect(pieces().map((part) => part.text())).toEqual(['𠮷', '<b>品牌</b>', '你', '好'])
    expect(canvas.find('b').exists()).toBe(false)
    expect(pieces()[1].element.style.fontWeight).toBe('700')
    expect(pieces()[3].element.style.fontFamily).toContain('KaiTi')
    await canvas.get('.yk-canvas-heading').trigger('dblclick')
    expect(canvas.get('.yk-canvas-input').text()).toBe(text)
    await canvas.setProps({ preview: true, variables: [{ key: 'x', value: '新名字' }] })
    expect(pieces().map((part) => part.text())).toEqual(['𠮷', '新名字', '你', '{{y}}'])
  })
  it('旧文案补丁清除过期样式，撤销还原，复制与补丁不共享引用，锁定层拒绝写入', () => {
    const { doc, node, page } = fixture()
    const history = createHistory(doc)
    const patch = (patch: NodePatch) => history.dispatch(page.id, { type: 'patch', id: node.id, patch })
    const current = () => history.doc.pages[0].nodes[0]
    patch({ text: '新文字' })
    expect(current().textRuns).toBeUndefined()
    history.undo()
    expect(current().textRuns).toEqual(runs)
    const change: TextRun[] = [{ start: 0, end: 2, style: { weight: 500 } }]
    patch({ textRuns: change })
    change[0].style.weight = 700
    expect(current().textRuns![0].style.weight).toBe(500)
    history.dispatch(page.id, { type: 'duplicate', id: node.id })
    expect(history.doc.pages[0].nodes[1].textRuns![0].style).not.toBe(current().textRuns![0].style)
    patch({ locked: true })
    expect(() => patch({ textRuns: undefined })).toThrow(/解锁/)
  })
  it('实例跟随源格式，根文案、属性与子层覆盖独立；源范围变化刷新投影', () => {
    const { node } = fixture()
    const item = makeInstance(node)
    const first = projectInstance(item, node)
    const next = projectInstance(item, { ...node, textRuns: [runs[0]] }, first)
    expect(next.page.nodes[0].textRuns).toEqual([runs[0]])
    expect(resolveInstance({ ...item, customText: text }, node).textRuns).toBeUndefined()
    node.componentProps = [{ id: 'p', kind: 'text', name: '标题', targetId: node.id }]
    expect(resolveInstance({ ...item, propValues: [{ id: 'p', value: '新文' }] }, node).textRuns).toBeUndefined()
    const box = { ...makeNode('section'), children: [node] }
    const copy = { ...makeInstance(box), textOverrides: [{ id: node.id, text: '标题' }] }
    expect(resolveInstance(copy, box).children[0].textRuns).toBeUndefined()
    expect(node.textRuns).toEqual(runs)
  })
  it('导入同名变量时重排受影响的范围，不污染原组件', () => {
    const { doc, node } = fixture()
    const file = parseComponent(exportComponent(doc, node.id))
    const page = { id: 'other', name: '其他页', nodes: [] }
    const target: DesignDoc = { schemaVersion: 2, pages: [page], variables: [{ key: 'x', value: '冲突' }] }
    const { next } = planComponentImport(target, page, file, new Map())
    const added = next.pages[0].nodes[0]
    expect(added.text).toBe('𠮷{{x_2}}你{{y}}')
    expect(added.textRuns?.map(({ start, end }) => [start, end])).toEqual([[0, 2], [2, 9], [10, 15]])
    expect(file.root.textRuns).toEqual(runs)
  })
  it('属性栏选区由键盘操作，点选部分变量时应用完整范围；清除后可恢复', async () => {
    const { node } = fixture()
    delete node.textRuns
    const editor = mount(InspectorText, { attachTo: document.body, props: { value: text, label: '标题', multiline: true, rich: node } })
    const area = editor.get<HTMLTextAreaElement>('textarea')
    area.element.focus()
    area.element.setSelectionRange(3, 5)
    await area.trigger('select')
    await area.trigger('keydown', { key: 'b', ctrlKey: true })
    const changed = () => editor.emitted<[NodePatch]>('format')!.at(-1)![0]
    expect(changed()).toEqual({ textRuns: [{ start: 2, end: 7, style: { weight: 700 } }] })
    await editor.setProps({ rich: { ...node, ...changed() } })
    await editor.get('[aria-label="清除选区格式"]').trigger('click')
    expect(changed()).toEqual({ textRuns: undefined })
  })
})
