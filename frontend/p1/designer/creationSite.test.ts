import { describe, expect, it } from 'vitest'
import { buildCreation } from './creationLayers'
import { draftPlan, planRequest, readPlan, type PageSpec } from './creationPlan'
import { siteAlternatives, siteContext, siteGoals } from './creationSite'
import { createHistory, makeNode, validateDesign } from './engine'
import type { DesignDoc, DesignNode } from './model'
import { blankPage } from './pages'
import { makeWidget } from './widgets'

const page = blankPage('首页')
const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
const context = siteContext('page', doc.pages, page, [])
const portfolio = '创建四页整站：首页、精选作品、关于我们、联系咨询。'
const service = '创建五页整站：首页、服务价格、在线预约、常见问题、联系表单。'
const analytics = '创建三页整站：数据概览、访问趋势、渠道明细。'
const draft = (request: string) => draftPlan('pages', request, '溪谷')
const alternatives = (request: string) => siteAlternatives(draft(request), request, 'auto', context)
function all(nodes: DesignNode[]): DesignNode[] {
  return nodes.flatMap((node) => [node, ...all(node.children)])
}

describe('整站设计上下文', () => {
  it('匿名统计不穿过锁定、隐藏和共享源边界，选区为空不扩大到当前页', () => {
    const active = blankPage('内部页名')
    const group = makeNode('section')
    group.style.columns = 2
    const button = { ...makeNode('button'), text: '内部文案', href: 'https://example.test' }
    const chart = makeWidget('chart')
    chart.widget!.items[0].label = '未公开渠道统计'
    group.children = [chart, button, { ...makeNode('booking'), locked: true }]
    active.nodes = [group, makeNode('heading'), { ...makeNode('form'), hidden: true },
      { ...makeNode('section'), reusable: true, children: [makeNode('booking')] }]
    const other = { ...blankPage('另一个项目页'), nodes: [makeWidget('table')] }
    const pages = [active, other]
    const structure = siteContext('selection', pages, active, [group.id, chart.id])
    expect(structure).toMatchObject({ 标题: 0, 按钮: 1, 图表: 1, 表单: 0, 预约: 0, 表格: 0, 布局: { '2 列网格': 1 } })
    expect(siteContext('selection', pages, active, [])).toEqual(context)
    expect(siteContext('page', pages, active, [])).toMatchObject({ 标题: 1, 表格: 0, 表单: 0, 预约: 0 })
    expect(siteContext('project', pages, active, [])).toMatchObject({ 标题: 1, 表格: 1, 预约: 0 })
    const request = planRequest('pages', '设计三页', { copy: [] }, { goal: siteGoals.story, structure })
    expect(request).toContain('2 列网格')
    expect(request).not.toMatch(/内部|example\.test|艺术中心/)
    for (const value of [group.id, button.id, active.id, chart.widget!.items[0].label])
      expect(request).not.toContain(value)
    const raw = draft('三页整站：首页、概况、动态')
    expect(siteAlternatives(raw, '', 'auto', structure)[0].title).toBe('趋势优先')
    expect(siteAlternatives(raw, '', 'story', structure)[0].title).toBe('概览解读')
  })
})

describe('整站三版结构和访问路径', () => {
  it.each([portfolio, service, analytics, '创建一个预约页面，包含首屏、预约和常见问题。'])(
    '%s 三种不同原生结构均可预演、一次应用和撤销', (request) => {
      const results = alternatives(request)
      const original = readPlan(draft(request), 'pages')
      expect(results).toHaveLength(3)
      const shapes = new Set<string>()
      for (const option of results) {
        const specs = readPlan(option.json, 'pages')
        expect(specs.map((p) => p.name)).toEqual(original.map((p) => p.name))
        shapes.add(specs[0].blocks.map((b) => b.kind).join(','))
        if (request.includes('预约'))
          expect(specs.flatMap((p) => p.blocks).filter((b) => b.kind === 'booking')).toHaveLength(1)
        const { command, pages } = buildCreation(specs, 'pages', doc, page, '溪谷', [], 'link', 'bold', true, option.path)
        const history = createHistory(doc)
        history.dispatch(page.id, command)
        expect(history.doc.pages.slice(1)).toEqual(pages)
        history.undo()
        expect(history.doc).toEqual(doc)
        history.redo()
        validateDesign(history.doc)
      }
      expect(shapes.size).toBe(3)
    },
  )

  it('路径只引用采纳的新页，行动页排除后重新定向，目录在手机端单列', () => {
    for (const option of alternatives(service)) {
      const specs = readPlan(option.json, 'pages')
      const build = (selected: PageSpec[]) => buildCreation(selected, 'pages', doc, page, '溪谷', [],
        'none', 'original', false, option.path).pages
      const full = build(specs)
      const subset = build(specs.filter((p) => p.name !== '在线预约'))
      const firstTarget = (pages: typeof full) => all(pages[0].nodes[1].children).find((n) => n.href)?.href
      if (option.path === 'act') {
        expect(firstTarget(full)).toBe('#' + full[2].id)
        expect(firstTarget(subset)).toBe('#' + subset.at(-1)!.id)
      } else if (option.path === 'browse') {
        const grid = subset[0].nodes[0].children[1]
        expect(grid.style.columns).toBe(2)
        expect(grid.children.every((child) => child.style.widthMode === 'fill')).toBe(true)
        expect(grid.mobile?.columns).toBe(1)
      } else {
        expect(firstTarget(full)).toBe('#' + full[1].id)
        expect(full[1].nodes[1].children.at(-1)?.href).toBe('#' + full[2].id)
      }
      const valid = subset.map((p) => '#' + p.id)
      for (const p of subset) {
        expect(p.nodes[0].children[1].children.map((n) => n.href)).toEqual(valid)
        all(p.nodes).filter((n) => n.href).forEach((n) => expect(valid).toContain(n.href))
      }
    }
  })

  it('衍生不丢原稿区块，满额无法区分时去重，不接收未知字段或纯导航页', () => {
    const blocks = Array.from({ length: 8 }, (_, i) => ({ kind: 'hero', title: '展厅' + i, description: '' }))
    const raw = JSON.stringify({ pages: [{ name: '参展', blocks }] })
    const options = siteAlternatives(raw, '', 'auto', context, true)
    expect(options).toHaveLength(1)
    expect(readPlan(options[0].json, 'pages')[0].blocks).toEqual(blocks)
    expect(() => siteAlternatives('{"pages":[],"path":"act"}', '', 'auto', context)).toThrow(/未知字段/)
    const nav = JSON.stringify({ pages: [{ name: '展厅', blocks: [{ ...blocks[0], kind: 'nav' }] }] })
    expect(() => siteAlternatives(nav, '', 'auto', context)).toThrow(/非导航/)
  })
})
