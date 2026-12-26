import { describe, expect, it } from 'vitest'
import { createHistory } from './engine'
import { indexLayers } from './layerMove'
import type { LayoutIssue } from './layoutAudit'
import { layoutActions, previewRepair, previewRepairs } from './layoutRepair'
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
  it('跨端链接与当前断点样式在同层合并，预览不写入且整批一次撤销', () => {
    const { doc, page, target } = sample({ kind: 'button', href: '#missing',
      style: { widthMode: 'fixed', widthPx: 16, color: '#222222' } })
    doc.pages.push({ id: 'next', name: '预约', nodes: [] })
    const link: LayoutIssue = { ...issue, kind: 'broken-link' }
    const size: LayoutIssue = { ...issue, kind: 'small-target', size: { width: 16, height: 50 } }
    const history = createHistory(doc)
    const { rows, command, draft } = previewRepairs(doc, page, [size, link], new Map([[target.id, 'next']]))!
    expect(rows[1].summary).toContain('全端链接：失效页面 → 2 · 预约')
    expect(command).toEqual({ type: 'batch', commands: [
      { type: 'patch', id: 'target', patch: { href: '#next', mobile: { radius: 8, widthPx: 24 } } },
    ] })
    expect(target.href).toBe('#missing')
    expect(history.canUndo).toBe(false)
    history.dispatch(page.id, command)
    expect(history.doc).toEqual(draft)
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toEqual(draft)
  })

  it('不猜测链接目标，不覆盖已有动作、其他端切换状态或锁定子树，拒绝无效整批', () => {
    const { doc, page, target } = sample({ kind: 'button', href: '#' }, { style: { gap: 80 } })
    doc.pages.push({ id: 'next', name: '预约', nodes: [] })
    const link: LayoutIssue = { ...issue, kind: 'empty-link' }
    const run = (id?: string) => previewRepairs(doc, page, [{ ...issue, id: 'root' }, link],
      id ? new Map([[target.id, id]]) : undefined)
    for (const id of [undefined, 'home', 'gone', 'https://example.org']) expect(run(id)).toBeUndefined()
    expect(run('next')).toBeDefined()
    target.href = '#next'
    expect(run('next')).toBeUndefined()
    target.href = '#'
    target.tablet = { buttonMode: 'toggle' }
    expect(run('next')).toBeUndefined()
    delete target.tablet
    target.toggleTarget = 'root'
    expect(run('next')).toBeUndefined()
    delete target.toggleTarget
    page.nodes[0].locked = true
    expect(previewRepair(doc, page, link, 'next')).toBeUndefined()
  })

  it('同层修复合并单个断点补丁，父子层共同预演、一次撤销并可重做', () => {
    const { doc, page, target } = sample({ kind: 'text', style: { fontSize: 11, color: '#aaaaaa' } },
      { style: { gap: 88, padding: 64 }, mobile: { radius: 12 } })
    const issues: LayoutIssue[] = [
      { ...issue, kind: 'small-text', fontSize: 11 },
      { ...issue, id: 'root', kind: 'gap' },
      { ...issue, kind: 'contrast', ink: '#aaaaaa', paper: '#ffffff', minimum: 4.5 },
      { ...issue, id: 'root', kind: 'padding' },
    ]
    const history = createHistory(doc)
    const { command, draft, rows, ids } = previewRepairs(doc, page, issues)!
    expect(ids).toEqual(['target', 'root'])
    expect(rows.map((item) => item.issue)).toEqual(issues)
    expect(command).toEqual({ type: 'batch', commands: [
      { type: 'patch', id: target.id, patch: { mobile: { radius: 8, color: '#767676', fontSize: 12 } } },
      { type: 'patch', id: 'root', patch: { mobile: { radius: 12, gap: 16, padding: 16 } } },
    ] })
    expect(target.mobile).toEqual({ radius: 8 })
    expect(history.canUndo).toBe(false)
    history.dispatch(page.id, command)
    expect(history.doc).toEqual(draft)
    expect(draft.pages[0].nodes[0].children[0].style).toEqual(target.style)
    expect(draft.pages[0].nodes[0].children[0].tablet).toEqual(target.tablet)
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toEqual(draft)
  })

  it('冲突、失效、空选、跨断点、不可写均拒绝整批，不产生部分草案', () => {
    const { doc, page, target } = sample({}, { style: { gap: 80 } })
    const valid = { ...issue, id: 'root' }
    for (const issues of [
      [], [valid, issue, { ...issue }], [valid, { ...issue, id: 'missing' }],
      [valid, { ...issue, device: 'desktop' }], [valid, { ...issue, kind: 'overlap' }],
    ] satisfies LayoutIssue[][]) expect(previewRepairs(doc, page, issues)).toBeUndefined()
    const color: LayoutIssue = { ...issue, kind: 'contrast', ink: '#aaaaaa', paper: '#ffffff', minimum: 4.5 }
    target.kind = 'text'
    expect(previewRepairs(doc, page, [color, { ...color, paper: '#000000', ink: '#222222' }])).toBeUndefined()
    const size: LayoutIssue = { ...issue, kind: 'small-text', fontSize: 11 }
    target.tokenRefs = [{ field: 'fontSize', tokenId: 'type' }]
    expect(previewRepairs(doc, page, [valid, size])).toBeUndefined()
    delete target.tokenRefs
    target.locked = true
    expect(previewRepairs(doc, page, [valid, size])).toBeUndefined()
    expect(page.nodes[0].mobile).toBeUndefined()
  })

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
