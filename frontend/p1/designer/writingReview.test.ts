import { describe, expect, it } from 'vitest'
import { copyTargets, writingRequest, readSuggestions, reviewCommand } from './writingReview'
import { createHistory, makeNode } from './engine'
import type { DesignPage } from './model'
function fixture() {
  const title = { ...makeNode('heading'), text: '初见 {{name}}' }
  const group = { ...makeNode('section'), children: [title, makeNode('text')] }
  const page: DesignPage = { id: 'p', name: '首页', nodes: [group, makeNode('button')] }
  return { page, group, title, targets: copyTargets(page, [group.id]) }
}
describe('文案提案的作用范围', () => {
  it('跳过已设置局部格式的文案，避免改写破坏样式区间', () => {
    const { page, group, title } = fixture()
    group.children[0] = { ...title, textRuns: [{ start: 0, end: 2, style: { weight: 700 } }] }
    expect(copyTargets(page, [group.id]).map((row) => row.text)).toEqual([group.children[1].text])
  })

  it('只按画布顺序提供选定公开文案，并跳过锁定、隐藏和共享子树', () => {
    const { page, targets, title, group } = fixture()
    expect(targets.map((row) => row.text)).toEqual(group.children.map((row) => row.text))
    const prompt = writingRequest(targets, '简短')
    expect(prompt).toContain('{{name}}')
    expect(prompt).not.toContain(title.id)
    expect(prompt).not.toContain(page.nodes[1].text)
    for (const key of ['locked', 'hidden', 'reusable'] as const) {
      const source = { ...page, nodes: [{ ...group, [key]: true }] }
      expect(copyTargets(source, [title.id])).toEqual([])
    }
    expect(copyTargets({ ...page, nodes: Array.from({ length: 20 }, () => makeNode('text')) }, [])).toHaveLength(
      12,
    )
  })
  it('拒绝重复、范围外、额外属性、新增或丢失变量和无效文案，过滤原文', () => {
    const { targets } = fixture()
    const row = { key: 'T2', text: '清晨' }
    for (const changes of [
      [row, row],
      [{ ...row, key: 'T3' }],
      [{ ...row, style: {} }],
      [{ ...row, text: '{{id}}' }],
      [{ ...row, key: 'T1' }],
      [{ ...row, text: ' ' }],
      [{ ...row, text: '字'.repeat(501) }],
    ]) {
      expect(() => readSuggestions(JSON.stringify({ changes }), targets)).toThrow()
    }
    expect(() => readSuggestions('not JSON', targets)).toThrow()
    expect(
      readSuggestions(JSON.stringify({ changes: [row, { key: 'T1', text: targets[0].text }] }), targets),
    ).toEqual([row])
  })
  it('文案变化后不接受旧提案；已勾选内容用一条批处理命令撤销', () => {
    const { page, group, targets, title } = fixture()
    const rows = [
      { key: 'T1', text: '你好 {{name}}' },
      { key: 'T2', text: '出发' },
    ]
    const h = createHistory({ schemaVersion: 2, pages: [page] })
    const current = () => h.doc.pages[0].nodes[0].children
    h.dispatch('p', reviewCommand(page, [group.id], targets, rows))
    expect(current().map((row) => row.text)).toEqual(rows.map((row) => row.text))
    expect(() => reviewCommand(h.doc.pages[0], [group.id], targets, rows)).toThrow('已变化')
    h.undo()
    expect(current()[0].text).toEqual(title.text)
    expect(current()[1].text).toEqual(targets[1].text)
    expect(h.canUndo).toBe(false)
    expect(() => reviewCommand(page, [group.id], targets, [])).toThrow()
  })
})
