import { describe, expect, it } from 'vitest'
import { adaptations } from './breakpointAdapt'
import { breakpointLink, previewLink } from './breakpointLink'
import { precisionCommand, precisionLink } from './breakpointPrecision'
import { devices } from './breakpointPreview'
import { createHistory } from './engine'
import type { DesignDoc, DesignNode } from './model'

function fixture() {
  const title: DesignNode = {
    id: 'h', kind: 'heading', text: '标题', children: [], style: { fontSize: 48, padding: 32 },
    mobile: { padding: 0, fontSize: 32 }, tablet: { padding: 32 },
  }
  const doc: DesignDoc = { schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes: [title] }] }
  const link = (nodes = [title], locked = false) => precisionLink(doc, 'p', breakpointLink(doc, 'p', nodes, locked))
  return { doc, title, link }
}

describe('精细断点编辑', () => {
  it('同步、分端和恢复合为一条历史，试算包含未显式写入的跟随端', () => {
    const { doc, link, title } = fixture()
    const snapshot = link()
    const history = createHistory(doc)
    const command = precisionCommand(snapshot, {
      fontSize: { mobile: 26, desktop: 40, tablet: 40 },
      padding: { tablet: 'inherit' }, letterSpacing: { mobile: -0.5, tablet: 0 },
    }, devices)!
    expect(command.commands).toHaveLength(1)
    const { draft, changes } = previewLink(doc, 'p', snapshot, command, ['fontSize', 'padding', 'letterSpacing'])
    expect(changes.get('fontSize')?.cells.tablet).toMatchObject({ from: '继承桌面', value: 40 })
    expect(changes.get('padding')?.affected.has('tablet')).toBe(true)
    expect(draft.pages[0].nodes[0].tablet).toEqual({ letterSpacing: 0 })
    expect(draft.pages[0].nodes[0].mobile).toEqual({ padding: 0, fontSize: 26, letterSpacing: -0.5 })
    expect(title.tablet).toEqual({ padding: 32 })
    expect(history.canUndo).toBe(false)
    history.dispatch('p', command)
    expect(history.doc).toEqual(draft)
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toEqual(draft)
  })

  it('跳过未选端，保留原有同值覆盖，显式小端值可与本次桌面值不同', () => {
    const { link } = fixture()
    expect(precisionCommand(link(), {
      fontSize: { desktop: 36, tablet: 48, mobile: 18 }, padding: { desktop: 20 },
    }, ['tablet', 'desktop'])?.commands).toEqual([{
      type: 'patch', id: 'h', patch: { style: { fontSize: 36, padding: 20 }, tablet: { padding: 32, fontSize: 48 } },
    }])
    expect(precisionCommand(link(), { padding: { mobile: 0, tablet: 32 } }, devices)).toBeUndefined()
    expect(precisionCommand(link(), { padding: { mobile: 12 } }, [])).toBeUndefined()
  })

  it('混合选区按层保护令牌，仍可恢复令牌继承', () => {
    const { link, title, doc } = fixture()
    const second = { ...title, id: 'h2', style: { fontSize: 24 } }
    doc.pages[0].nodes.push(second)
    title.tokenRefs = [{ field: 'fontSize', tokenId: 'size' }]
    doc.styleTokens = [{ id: 'size', name: '大标题', kind: 'fontSize', value: 56 }]
    const snapshot = link([title, second])
    expect(snapshot.rows.find(row => row.field === 'fontSize')?.protectedCount).toBe(1)
    expect(precisionCommand(snapshot, { fontSize: { desktop: 28 } }, devices)?.commands).toEqual([
      { type: 'patch', id: 'h2', patch: { style: { fontSize: 28 } } },
    ])
    expect(precisionCommand(link(), { fontSize: { mobile: 'inherit' } }, devices)?.commands).toHaveLength(1)
  })

  it('拒绝非法输入、只读、过期、锁定、固定布局和局部文字格式', () => {
    const { link, title } = fixture()
    const edits = { padding: { mobile: 16 } }
    for (const mobile of [NaN, Infinity, -1, 201, 8.5])
      expect(precisionCommand(link(), { padding: { mobile }, opacity: { mobile: 50 } }, devices)).toBeUndefined()
    expect(precisionCommand(link([title], true), edits, devices)).toBeUndefined()
    expect(precisionCommand(link([{ ...title }]), edits, devices)).toBeUndefined()
    title.style.widthMode = 'fixed'
    expect(precisionCommand(link(), edits, devices)).toBeUndefined()
    title.textRuns = [{ start: 0, end: 1, style: { fontSize: 30 } }]
    expect(precisionCommand(link(), { fontSize: { tablet: 28 } }, devices)).toBeUndefined()
    title.locked = true
    expect(precisionCommand(link(), { opacity: { mobile: 0 } }, devices)).toBeUndefined()
  })

  it('分项建议仅收紧纯分项继承值，跳过本端覆盖和总值例外', () => {
    const { doc, title } = fixture()
    const hero: DesignNode = {
      id: 's', kind: 'section', text: '', style: { paddingLeft: 44, columnGap: 48 },
      mobile: { paddingLeft: 44 }, tablet: { gap: 12 }, children: [title, { ...title, id: 'h2' }],
    }
    doc.pages[0].nodes = [hero]
    const items = adaptations(breakpointLink(doc, 'p', [hero], false), { mobile: 390, tablet: 768, desktop: 1440 })
    expect(items.map(item => [item.device, item.field, item.after])).toEqual([
      ['mobile', 'columnGap', 16], ['tablet', 'paddingLeft', 32],
    ])
  })
})
