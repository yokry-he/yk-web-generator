// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import { editTextRuns } from './textEditing'
import { changeType, typeFields, updateSamples } from './typeManagement'
import { readFavorites } from './typeFavorites'
import { captureType } from './typeShelf'

const bold = { weight: 700 } as const
const red = { color: '#ff0000' }
const runs = [{ start: 0, end: 2, style: bold }, { start: 3, end: 5, style: red }]

describe('属性栏文字重排', () => {
  it('同字重复插入时尊重输入前选区，边缘插入不扩张原格式', () => {
    expect(editTextRuns('字字字字字', '字字字字字字', runs, { start: 0, end: 0 })).toEqual([
      { start: 1, end: 3, style: bold }, { start: 4, end: 6, style: red },
    ])
    expect(editTextRuns('字字字字字', '字字字字', runs, undefined, 1)).toEqual([
      { start: 0, end: 1, style: bold }, { start: 2, end: 4, style: red },
    ])
  })
  it('跨段替换保留两侧，段内替换沿用样式，删除不留空片段', () => {
    expect(editTextRuns('ABCDE', 'A新文字E', runs)).toEqual([
      { start: 0, end: 1, style: bold }, { start: 4, end: 5, style: red },
    ])
    expect(editTextRuns('ABCDE', '新CDE', runs)).toEqual([
      { start: 0, end: 1, style: bold }, { start: 2, end: 4, style: red },
    ])
    expect(editTextRuns('ABCDE', '', runs)).toBeUndefined()
  })
  it('拼成变量时首字符决定样式，代理对不被截断，相邻等值片段合并', () => {
    expect(editTextRuns('{x}}甲', '{{x}}甲', runs, { start: 1, end: 1 })).toEqual([
      { start: 0, end: 5, style: bold }, { start: 5, end: 6, style: red },
    ])
    expect(editTextRuns('AB', '𠮷AB', [runs[0]])).toEqual([{ start: 2, end: 4, style: bold }])
    expect(editTextRuns('ABCDE', 'ABDE', [runs[0], { ...runs[1], style: bold }]))
      .toEqual([{ start: 0, end: 4, style: bold }])
  })
  it('原文和富文本同一步撤销、重做', () => {
    const node = { ...makeNode('heading'), text: 'ABCDE', textRuns: runs }
    const history = createHistory({ schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [node] }] })
    const text = 'A文字E'
    const textRuns = editTextRuns(node.text, text, runs)
    history.dispatch('home', { type: 'patch', id: node.id, patch: { text, textRuns } })
    history.undo()
    expect(history.doc.pages[0].nodes[0]).toMatchObject(node)
    history.redo()
    expect(history.doc.pages[0].nodes[0]).toMatchObject({ text, textRuns })
  })
})

describe('文字样式管理', () => {
  it('常用字体去重并拒绝未知字体、原型键和无效存储', () => {
    expect(readFavorites('["mono","sans","mono","constructor","url(x)",3]')).toEqual(['mono', 'sans'])
    expect(() => readFavorites('{}')).toThrow()
  })
  it('按字段应用或恢复，保留令牌、非文字属性及稀疏继承', () => {
    const current = { fontSize: 36, lineHeight: 2, letterSpacing: 0 }
    const local = { radius: 4, fontSize: 36, letterSpacing: 0 }
    const refs = [{ field: 'fontSize', tokenId: 'title' }] as const
    expect(changeType(current, local, [...refs], typeFields, captureType(current))).toBeUndefined()
    expect(changeType(current, local, [...refs], typeFields, captureType({ letterSpacing: -1 })))
      .toEqual({ ...local, lineHeight: 1.5, letterSpacing: -1 })
    expect(changeType(current, local, [...refs], typeFields, null)).toEqual({ radius: 4, fontSize: 36 })
    expect(local.letterSpacing).toBe(0)
  })
  it('批量同步仅更新勾选样式的所选字段，不污染撤销快照', () => {
    const samples = ['甲', '乙', '丙'].map((name, i) => ({ name, style: captureType({ fontSize: 16 + i }) }))
    const next = updateSamples(samples, ['甲', '丙'], ['lineHeight'], captureType({ lineHeight: 1.8 }))
    expect(next.map(s => [s.style.fontSize, s.style.lineHeight])).toEqual([[16, 1.8], [17, 1.5], [18, 1.8]])
    expect(samples[0].style.lineHeight).toBe(1.5)
  })
})
