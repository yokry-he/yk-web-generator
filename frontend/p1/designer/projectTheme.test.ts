import { describe, expect, it } from 'vitest'
import { makeProject } from '../studio'
import { planDelivery } from '../delivery/manifest'
import { boundStyle } from './canvasStyle'
import { createHistory, makeNode, validateDesign } from './engine'
import { sourcesFor } from './instances'
import type { DesignDoc, StyleToken } from './model'
import { initialTheme, planProjectTheme } from './projectTheme'
import { palettes, resolvePalette } from './workbenchPalette'
import { startDesign } from './presets'

function sample(): DesignDoc {
  const section = makeNode('section')
  section.children.push(makeNode('text'), makeNode('button'))
  return { schemaVersion: 2, pages: [
    { id: 'home', name: '首页', nodes: [section] },
    { id: 'team', name: '团队', nodes: [makeNode('button')] },
  ] }
}
describe('项目主题工作台', () => {
  it('预览不污染项目；应用为一次可撤销的跨页编辑；撤销和重做不丢失样式', () => {
    const doc = sample()
    const history = createHistory(doc)
    const before = JSON.stringify(doc)
    const settings = { ...initialTheme(doc), radius: 13, fontSize: 17, gap: 21, accent: '#ffddee' }
    const { draft, edit } = planProjectTheme(doc, settings)
    expect(JSON.stringify(doc)).toBe(before)
    expect(history.canUndo).toBe(false)
    history.dispatch('home', edit)
    expect(history.doc).toEqual(draft)
    const sources = sourcesFor(draft)
    expect(boundStyle(draft.pages[0].nodes[0], 'desktop', sources).gap).toBe(21)
    expect(boundStyle(draft.pages[0].nodes[0].children[0], 'desktop', sources).fontSize).toBe(17)
    expect(boundStyle(draft.pages[1].nodes[0], 'desktop', sources)).toMatchObject({
      radius: 13, background: resolvePalette('mint', false, settings.accent).primary,
    })
    expect(initialTheme(draft)).toEqual(settings)
    expect(planProjectTheme(draft, settings).draft).toBe(draft)
    expect(() => history.dispatch('home', edit)).toThrow(/重新预览/)
    history.undo()
    expect(history.doc).toBe(doc)
    history.redo()
    expect(history.doc).toEqual(draft)
  })

  it('24 套预设可在两种模式间反复切换，主题和绑定在独立交付后仍有效', () => {
    const project = makeProject('工作室', 2, 'mountain')
    let doc = startDesign(project)
    for (const item of palettes) for (const dark of [false, true]) {
      const settings = { ...initialTheme(doc), id: item.id, accent: item.accent, dark }
      doc = planProjectTheme(doc, settings).draft
      expect(initialTheme(doc)).toEqual(settings)
      expect(doc.styleTokens).toHaveLength(11)
    }
    const delivered = planDelivery({ ...project, design: doc }).site.design
    validateDesign(delivered)
    const sources = sourcesFor(delivered)
    for (const page of delivered.pages) {
      expect(boundStyle(page.nodes[0], 'desktop', sources).background).toBe(resolvePalette('amber', true).bg)
      expect(page.nodes[1].style.backgroundImage).toBe('hero')
      expect(boundStyle(page.nodes[1].children[0], 'desktop', sources).color).toBe('#ffffff')
    }
  })

  it('保留断点、固定布局、锁定子树与自定义令牌；不允许锁定后通过旧绑定间接改色', () => {
    const doc = sample()
    const root = doc.pages[0].nodes[0]
    root.locked = true
    const fixed = makeNode('section')
    fixed.style.heightMode = 'fixed'
    fixed.children.push(makeNode('text'))
    doc.pages[1].nodes.push(fixed)
    const button = doc.pages[1].nodes[0]
    button.mobile = { radius: 2 }
    doc.styleTokens = [{ id: 'custom', name: '品牌原色', kind: 'color', value: '#111111' }]
    button.tokenRefs = [{ field: 'background', tokenId: 'custom' }]
    const { draft, rebound } = planProjectTheme(doc, initialTheme(doc))
    expect(draft.pages[0]).toBe(doc.pages[0])
    expect(draft.styleTokens?.[0]).toEqual(doc.styleTokens[0])
    expect(rebound).toBe(1)
    expect(draft.pages[1].nodes[1].children[0].tokenRefs?.map((r) => r.field)).not.toContain('fontSize')
    expect(boundStyle(draft.pages[1].nodes[0], 'mobile', sourcesFor(draft)).radius).toBe(2)
    draft.pages[1].nodes[0].locked = true
    expect(() => planProjectTheme(draft, { ...initialTheme(doc), dark: true })).toThrow(/保护/)
  })

  it('容量不足、标识冲突和无效绑定必须原子拒绝', () => {
    const doc = sample()
    const settings = initialTheme(doc)
    const tokens: StyleToken[] = Array.from({ length: 54 }, (_, i) =>
      ({ id: 'id' + i, name: '令牌' + i, kind: 'spacing', value: 5 }))
    expect(() => planProjectTheme({ ...doc, styleTokens: tokens }, settings)).toThrow(/释放 1/)
    tokens[0].id = 'yk-theme-bg'
    expect(() => planProjectTheme({ ...doc, styleTokens: tokens }, settings)).toThrow(/标识/)
    const history = createHistory(doc)
    const { edit } = planProjectTheme(doc, settings)
    expect(() => history.dispatch('home', {
      ...edit, bindings: new Map([[doc.pages[1].nodes[0], [{ field: 'color', tokenId: 'missing' }]]]),
    })).toThrow()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
  })
})
