import { describe, expect, it } from 'vitest'
import { draftPlan, readPlan, referenceData, refinePlan } from './creationPlan'
import { buildCreation } from './creationLayers'
import { createHistory, makeNode } from './engine'
import { blankPage } from './pages'
import { paletteDrafts, preciseStyle, prepareStyle, readStyle, refineStyle, styleTargets } from './redesign'
import { contrastRatio } from './layoutAuditDesign'
import type { DesignDoc } from './model'

describe('整站草拟与续改', () => {
  const brand = '溪谷'
  const raw = draftPlan('pages', '创建四页整站：首页、精选作品、关于我们、联系咨询。', brand, '展出山间作品')
  it('保留页名顺序、项目目标和分页面内容，续改不覆盖前一轮', () => {
    const pages = readPlan(raw, 'pages')
    expect(pages.map((p) => p.name)).toEqual(['首页', '精选作品', '关于我们', '联系咨询'])
    expect(pages.map((p) => p.blocks[1].kind)).toEqual(['hero', 'features', 'hero', 'contact'])
    expect(pages[0].blocks[1].description).toBe('展出山间作品')
    expect(pages[1].blocks[1].items).toHaveLength(3)
    const next = refinePlan('pages', raw, '新增预约页', brand)
    const more = refinePlan('pages', next, '首页添加常见问题', brand)
    expect(readPlan(more, 'pages')[0].blocks.at(-1)?.kind).toBe('faq')
    expect(readPlan(more, 'pages')[4].blocks[1].kind).toBe('booking')
    expect(() => refinePlan('pages', more, '新增价格页', brand)).toThrow(/5 页/)
    const result = readPlan(refinePlan('pages', more, '删除关于我们', brand), 'pages')
    expect(result[1]).toEqual(pages[1])
    const page = blankPage('原稿')
    const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
    const draft = buildCreation(result, 'pages', doc, page, brand, [])
    const history = createHistory(doc)
    history.dispatch(page.id, draft.command)
    for (const created of draft.pages) {
      expect(created.nodes[0].children[1].children.map((node) => node.href))
        .toEqual(draft.pages.map((p) => '#' + p.id))
    }
    history.undo()
    expect(history.doc).toEqual(doc)
  })
  it('拒绝超限、清单矛盾和范围扩大', () => {
    const names = readPlan(draftPlan('pages', '三页：首页、作品和预约', brand), 'pages').map((p) => p.name)
    expect(names).toEqual(['首页', '作品', '预约'])
    expect(() => draftPlan('pages', '12页官网', brand)).toThrow(/5 页/)
    expect(() => draftPlan('pages', '三页：首页、预约', brand)).toThrow(/清单/)
    expect(() => refinePlan('pages', raw, '不存在添加表单', brand)).toThrow()
    const page = blankPage('原稿')
    page.nodes.push(makeNode('text'))
    expect(referenceData('selection', { name: brand, goal: '' }, [page], page, [])).toEqual({ copy: [] })
  })
})

describe('选区精确改版', () => {
  function scene() {
    const page = blankPage('画板')
    const root = makeNode('section')
    const button = makeNode('button')
    root.children = [makeNode('heading'), makeNode('text'), button, { ...makeNode('heading'), locked: true }]
    page.nodes = [root]
    const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
    return { page, root, button, doc, scope: () => styleTargets(page, [root.id], 'mobile', doc) }
  }
  it('按句区分目标、自动匹配按钮前景，保留原稿与上一轮改动', () => {
    const { page, root, doc, scope } = scene()
    const targets = scope()
    const first = preciseStyle(targets, '标题字号 28，正文行高 1.8；按钮改成墨绿；L1 间距 20')
    const rows = readStyle(refineStyle(targets, first, '标题居中'), targets)
    expect(rows.map((r) => r.key)).toEqual(['L1', 'L2', 'L3', 'L4'])
    expect(rows[1].style).toEqual({ fontSize: 28, textAlign: 'center' })
    expect(rows[2].style).toEqual({ lineHeight: 1.8 })
    expect(rows[3].style.background).toBe('#105447')
    expect(contrastRatio(rows[3].style.color ?? '#ffffff', rows[3].style.background!)).toBeGreaterThanOrEqual(4.5)
    const history = createHistory(doc)
    history.dispatch(page.id, prepareStyle(doc, page, targets, rows).command)
    const changed = history.doc.pages[0].nodes[0]
    expect(changed.mobile?.gap).toBe(20)
    expect(changed.children[3]).toEqual(root.children[3])
    history.undo()
    expect(history.doc).toEqual(doc)
  })
  it('叠加背景禁止改底色，子文本不依据未经合成的底色自动试色', () => {
    const { scope, root, button } = scene()
    root.style.overlayColor = '#123456'
    button.style.overlayColor = '#123456'
    const targets = scope()
    expect(targets.layers[0].allowed).not.toContain('background')
    expect(targets.layers[1].tone).toBe('unknown')
    expect(paletteDrafts(targets).every((item) => !item.styles.length)).toBe(true)
    expect(() => preciseStyle(targets, '按钮蓝色')).toThrow()
  })
  it('断点、编号、锁定和绑定约束不能借助多条要求绕过', () => {
    const { scope, button } = scene()
    button.tokenRefs = [{ field: 'background', tokenId: 'brand' }]
    const targets = scope()
    for (const text of ['标题居中；L5 加粗', '桌面标题加粗', '按钮蓝色', '标题字号 37', '容器两列', '正文行高 3', '表单圆角 20'])
      expect(() => preciseStyle(targets, text)).toThrow()
  })
})
