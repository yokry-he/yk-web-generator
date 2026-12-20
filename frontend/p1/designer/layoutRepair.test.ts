import { describe, expect, it } from 'vitest'
import { createHistory } from './engine'
import { indexLayers } from './layerMove'
import type { LayoutIssue } from './layoutAudit'
import { layoutActions, previewRepair } from './layoutRepair'
import type { DesignDoc, DesignNode } from './model'

const issue: LayoutIssue = {
  id: 'target', kind: 'gap', label: '内容', detail: '间距过大', suggestion: '缩小间距', device: 'mobile',
}

function sample(patch: Partial<DesignNode> = {}, parent: Partial<DesignNode> = {}) {
  const target: DesignNode = {
    id: issue.id, kind: 'section', text: '内容', children: [],
    style: { padding: 72, gap: 80, color: '#123456' }, mobile: { radius: 8 }, tablet: { gap: 20 },
    ...patch,
  }
  const root: DesignNode = { id: 'root', kind: 'section', text: '父级', style: {}, children: [target], ...parent }
  const page = { id: 'home', name: '首页', nodes: [root] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  return { doc, page, target }
}

describe('断点修复规则', () => {
  it('设计建议仅修改审查字段，不开放令牌、按钮状态、独立四角和固定高度标题的修改入口', () => {
    const contrast: LayoutIssue = { ...issue, kind: 'contrast', ink: '#aaaaaa', paper: '#ffffff', minimum: 4.5 }
    const heading: LayoutIssue = { ...issue, kind: 'hierarchy', heading: 14, body: 16 }
    const radius: LayoutIssue = { ...issue, kind: 'consistency', radius: 16, common: 6 }
    const { doc, page, target } = sample({ kind: 'text', style: { color: '#aaaaaa', fontSize: 16 } })
    expect(previewRepair(doc, page, contrast)?.command).toEqual({
      type: 'patch', id: target.id, patch: { mobile: { radius: 8, color: '#767676' } },
    })
    expect(target.mobile).toEqual({ radius: 8 })
    const protectedCases: [LayoutIssue, Partial<DesignNode>][] = [
      [contrast, { kind: 'text', tokenRefs: [{ field: 'color', tokenId: 'ink' }] }],
      [contrast, { kind: 'button', style: { hoverBackground: '#222222' } }],
      [heading, { kind: 'heading', tokenRefs: [{ field: 'fontSize', tokenId: 'title' }] }],
      [heading, { kind: 'heading', mobile: { heightMode: 'fixed' } }],
      [radius, { kind: 'button', tokenRefs: [{ field: 'radius', tokenId: 'corner' }] }],
      [radius, { kind: 'button', style: { radiusTopLeft: 16 } }],
      [radius, { kind: 'button', locked: true }],
    ]
    for (const [finding, node] of protectedCases) {
      const guarded = sample(node)
      expect(layoutActions(indexLayers(guarded.page.nodes), finding)).toBeUndefined()
      expect(previewRepair(guarded.doc, guarded.page, finding)).toBeUndefined()
    }
  })

  it('预演与单步历史一致，不固化桌面继承值或删除其他覆盖', () => {
    const { doc, page, target } = sample()
    const history = createHistory(doc)
    const { command, draft } = previewRepair(doc, page, issue)!
    expect(target.mobile).toEqual({ radius: 8 })
    expect(history.canUndo).toBe(false)
    history.dispatch(page.id, command)
    expect(history.doc).toEqual(draft)
    expect(draft.pages[0].nodes[0].children[0]).toEqual({ ...target, mobile: { gap: 16, radius: 8 } })
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
  })

  it('平板仅覆盖本端内边距，桌面只补丁基础样式', () => {
    const { doc, page, target } = sample()
    expect(previewRepair(doc, page, { ...issue, device: 'tablet', kind: 'padding' })?.command)
      .toMatchObject({ patch: { tablet: { gap: 20, padding: 20 } } })
    expect(previewRepair(doc, page, { ...issue, device: 'desktop' })?.command)
      .toEqual({ type: 'patch', id: target.id, patch: { style: { ...target.style, gap: 32 } } })
    expect(previewRepair(doc, { ...page }, issue)).toBeUndefined()
  })

  it('锁定、隐藏、共享源和关联实例均不可借子层发起修改', () => {
    for (const guard of [{ locked: true }, { hidden: true }, { reusable: true }, { sourceId: 'shared' }]) {
      for (const { doc, page } of [sample(guard), sample({}, guard)]) {
        expect(layoutActions(indexLayers(page.nodes), issue)).toBeUndefined()
        expect(previewRepair(doc, page, issue)).toBeUndefined()
      }
    }
    const { doc, page } = sample({ kind: 'instance' })
    expect(previewRepair(doc, page, issue)).toBeUndefined()
  })

  it('保留令牌、分边和分轴值，不接管自由布局', () => {
    for (const kind of ['padding', 'gap'] as const) {
      const bound = sample({ tokenRefs: [{ field: kind, tokenId: 'space' }] })
      const split = sample({ mobile: { paddingRight: 20, rowGap: 15 } })
      const free = sample({}, { style: { freeLayout: true } })
      for (const { doc, page } of [bound, split, free])
        expect(previewRepair(doc, page, { ...issue, kind })).toBeUndefined()
    }
  })

  it('只对确认纵向溢出的固定高度正文放开高度，跳过局部文字格式', () => {
    const { doc, page, target } = sample({ kind: 'text', style: { heightMode: 'fixed', heightPx: 16 } })
    const overflow: LayoutIssue = { ...issue, kind: 'overflow' }
    expect(previewRepair(doc, page, overflow)).toBeUndefined()
    overflow.verticalOverflow = true
    expect(previewRepair(doc, page, overflow)?.command).toMatchObject({ patch: { mobile: { heightMode: 'hug' } } })
    target.textRuns = [{ start: 0, end: 1, style: { fontSize: 24 } }]
    expect(previewRepair(doc, page, overflow)).toBeUndefined()
  })
})
