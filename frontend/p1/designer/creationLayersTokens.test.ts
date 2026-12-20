import { describe, expect, it } from 'vitest'
import { buildCreation } from './creationLayers'
import { linkCreationStyles } from './creationLayersTokens'
import { draftPlan, readPlan, type PageSpec } from './creationPlan'
import { projectStyles, tokenKinds } from './designSystem'
import { createHistory, makeNode, validateDesign } from './engine'
import type { DesignDoc, DesignNode, StyleToken } from './model'
import { blankPage } from './pages'
import { tokenUsage } from './tokenThemes'

const plans = readPlan(draftPlan('pages', '三个页面，每页添加导航、产品展示和联系表单', '展览'), 'pages')
const current = blankPage('首页')
current.nodes.push(makeNode('heading'))
const doc: DesignDoc = { schemaVersion: 2, pages: [current] }
function descendants(nodes: DesignNode[]): DesignNode[] {
  return nodes.flatMap((node) => [node, ...descendants(node.children)])
}
const all = (pages: DesignDoc['pages']) => pages.flatMap((page) => descendants(page.nodes))

describe('P9.38 新页间共享令牌', () => {
  it('默认关闭，单页和追加区块不新增令牌、不插入绑定', () => {
    for (const draft of [
      buildCreation(plans, 'pages', doc, current, '', []),
      buildCreation(plans.slice(0, 1), 'pages', doc, current, '', [], 'none', 'bold', true),
      buildCreation(plans.slice(0, 1), 'blocks', doc, current, '', [], 'none', 'original', true),
    ]) {
      expect(draft.styles).toBeUndefined()
      expect(all(draft.pages).every((node) => !node.tokenRefs)).toBe(true)
      const history = createHistory(doc)
      history.dispatch(current.id, draft.command)
      expect(history.doc.styleTokens).toBeUndefined()
    }
  })

  it.each(['original', 'editorial', 'bold'] as const)('%s 按视觉方向最终值绑定，统计与实际使用一致', (look) => {
    const before = structuredClone(doc)
    const { pages, command, styles } = buildCreation(plans, 'pages', doc, current, '', [], 'home', look, true)
    expect(doc).toEqual(before)
    expect(command.type === 'batch' && command.commands[0].type).toBe('addPage')
    expect(command.type === 'batch' && command.commands.at(-1)?.type).toBe('styleTokens')
    const history = createHistory(doc)
    history.dispatch(current.id, command)
    expect(history.doc.pages[0]).toEqual(pages[0])
    expect(history.doc.pages.find((p) => p.id === current.id)).toEqual(current)
    const tokens = new Map(history.doc.styleTokens!.map((token) => [token.id, token]))
    const { counts } = tokenUsage(history.doc)
    expect(tokens.size).toBe(styles!.tokens.length)
    expect([...counts.values()].reduce((sum, n) => sum + n, 0)).toBe(styles!.bindings)
    expect(styles!.tokens.map((row) => row.token.kind)).toEqual(expect.arrayContaining(['color', 'fontSize', 'spacing']))
    for (const row of styles!.tokens) {
      expect(row.pages).toBeGreaterThanOrEqual(2)
      expect(row.uses).toBe(counts.get(row.token.id))
      expect(tokens.get(row.token.id)).toEqual(row.token)
    }
    for (const node of all(pages)) {
      for (const { field, tokenId } of node.tokenRefs ?? []) {
        const token = tokens.get(tokenId)!
        expect(token.kind).toBe(tokenKinds[field])
        expect(node.style[field]).toBe(token.value)
      }
    }
    expect(all(pages).some((node) => node.mobile?.padding && node.tokenRefs?.some((r) => r.field === 'padding'))).toBe(true)
    for (const page of pages) expect(projectStyles(page.nodes, tokens)).toEqual(page.nodes)
    history.undo()
    expect(history.doc).toEqual(before)
    expect(history.canUndo).toBe(false)
    history.redo()
    validateDesign(history.doc)
    expect(history.doc.styleTokens).toEqual([...tokens.values()])
  })

  it('旧页、同值令牌、已有绑定和主题不变，名称按去空白判重，标识独立避让', () => {
    const page = blankPage('首页')
    const old = makeNode('text')
    old.tokenRefs = [{ field: 'color', tokenId: 'creation-color-1' }]
    page.nodes.push(old)
    const source: DesignDoc = { schemaVersion: 2, pages: [page], styleTokens: [
      { id: 'creation-color-1', name: '旧背景', kind: 'color', value: '#ffffff' },
      { id: 'custom', name: ' 创作颜色 2 ', kind: 'fontSize', value: 14 },
    ], styleThemes: [{ name: '旧主题', values: [{ tokenId: 'creation-color-1', value: '#eeeeee' }] }] }
    const before = structuredClone(source)
    const draft = buildCreation(plans, 'pages', source, page, '', [], 'none', 'original', true)
    expect(source).toEqual(before)
    const history = createHistory(source)
    history.dispatch(page.id, draft.command)
    expect(history.doc.pages[0]).toEqual(before.pages[0])
    expect(history.doc.styleTokens!.slice(0, 2)).toEqual(before.styleTokens)
    expect(history.doc.styleThemes).toEqual(before.styleThemes)
    const added = history.doc.styleTokens!.slice(2)
    expect(added.find((t) => t.kind === 'color')!.name).toBe('创作颜色 3')
    expect(added.some((t) => t.value === '#ffffff')).toBe(true)
    expect(all(draft.pages).flatMap((n) => n.tokenRefs ?? []).every((r) => added.some((t) => t.id === r.tokenId))).toBe(true)
    history.undo()
    expect(history.doc).toEqual(before)
  })

  it.each([63, 64])('已有 %i 项：只用可用容量，未关联项保持原样且无悬空绑定', (size) => {
    const existing = Array.from({ length: size }, (_, i): StyleToken =>
      ({ id: 't' + i, name: '样式' + i, kind: 'spacing', value: i }))
    const source = { ...doc, styleTokens: existing }
    const draft = buildCreation(plans, 'pages', source, current, '', [], 'none', 'original', true)
    expect(draft.styles!.tokens).toHaveLength(64 - size)
    expect(draft.styles!.skipped).toBeGreaterThan(0)
    const history = createHistory(source)
    history.dispatch(current.id, draft.command)
    validateDesign(history.doc)
    expect(history.doc.styleTokens).toHaveLength(64)
    expect(history.doc.styleTokens!.slice(0, size)).toEqual(existing)
    expect(all(draft.pages).some((node) => node.style.fontSize && !node.tokenRefs?.some((r) => r.field === 'fontSize'))).toBe(true)
    if (size === 64) {
      expect(draft.styles!.bindings).toBe(0)
      expect(draft.command.type === 'batch' && draft.command.commands.every((c) => c.type === 'addPage')).toBe(true)
    }
    history.undo()
    expect(history.doc).toEqual(source)
  })

  it('页内重复不算跨页；相同数值不同类型不能共用令牌，已有字段绑定不覆盖', () => {
    const pages = ['甲', '乙'].map((name) => blankPage(name))
    for (const page of pages) {
      const node = makeNode('text')
      node.style = { padding: 14, fontSize: 14, gap: 0, color: '#ABCDEF' }
      page.nodes.push(node)
    }
    pages[1].nodes[0].style.color = '#abcdef'
    pages[0].nodes[0].tokenRefs = [{ field: 'fontSize', tokenId: 'old' }]
    pages[0].nodes.push(makeNode('heading'), makeNode('heading'))
    const result = linkCreationStyles(pages, [{ id: 'old', kind: 'fontSize', value: 14, name: '字号' }])
    expect(result.tokens.map((t) => t.token.kind).sort()).toEqual(['color', 'spacing'])
    expect(pages[0].nodes[0].tokenRefs![0]).toEqual({ field: 'fontSize', tokenId: 'old' })
    expect(pages[1].nodes[0].style.color).toBe('#abcdef')
  })

  it('整批校验失败不写入孤立令牌', () => {
    const specs: PageSpec[] = plans.slice(0, 2)
    const { command } = buildCreation(specs, 'pages', doc, current, '', [], 'none', 'original', true)
    if (command.type !== 'batch') throw Error('应生成批量命令')
    command.commands.push({ type: 'addPage', page: current })
    const history = createHistory(doc)
    expect(() => history.dispatch(current.id, command)).toThrow()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
  })
})
