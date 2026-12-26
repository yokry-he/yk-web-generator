import { describe, expect, it } from 'vitest'
import { makeProject } from '../studio'
import { buildBlueprintDesign, draftBlueprintPages } from './blueprintPages'
import { draftPlan, planRequest, readPlan } from './creationPlan'
import { siteAlternatives, siteContext } from './creationSite'
import { buildCreation } from './creationLayers'
import { checkSiteOutline, siteJourney, siteOutline } from './sitePlanning'
import { blankPage } from './pages'
import { createHistory, validateDesign } from './engine'
import type { DesignDoc } from './model'

const plan = (text: string) => readPlan(draftPlan('pages', text, '内部品牌', '未授权目标', true), 'pages')
const current = blankPage('首页')
const doc: DesignDoc = { schemaVersion: 2, pages: [current] }

describe('P13 整站规划', () => {
  it('蓝图中的设备清单和申请生成原生表格、表单，不修改项目', () => {
    const project = { ...makeProject('设备管理', 1, 'custom'), pages: ['设备概览', '设备清单', '借用申请'] }
    const result = buildBlueprintDesign(project, draftBlueprintPages(project))
    const table = result.pages[1].nodes[1].children.at(-1)?.widget
    expect(table?.kind).toBe('table')
    expect(table?.items[0].label).toBe('投影仪')
    expect(result.pages[2].nodes[1].children[1].form?.submit).toBe('提交申请')
    expect(project.design).toBeUndefined()
  })
  it('三版排版保留页序和唯一预约入口，首页结构各不相同', () => {
    const request = '制作咖啡馆网站，提供预约'
    const pages = plan(request)
    const variants = siteAlternatives(JSON.stringify({ pages }), request, 'auto',
      siteContext('page', doc.pages, current, []), true)
    expect(new Set(variants.map(v => v.first)).size).toBe(3)
    for (const variant of variants) {
      const result = readPlan(variant.json, 'pages')
      expect(result.map(p => p.name)).toEqual(pages.map(p => p.name))
      expect(result.flatMap(p => p.blocks).filter(b => b.kind === 'booking')).toHaveLength(1)
    }
  })
  it('审阅摘要不外发项目文案；回复须符合选定页序和结构', () => {
    const pages = plan('给咖啡馆做一个网站，顾客能看菜单、价格和预约')
    const outline = siteOutline(pages)
    expect(outline.sitemap.map(p => p.name)).toEqual(['首页', '到店菜单', '价格方案', '在线预约', '常见问题'])
    const request = planRequest('pages', '创建官网', { copy: [] }, { goal: '浏览', structure: {}, outline })
    expect(request).toContain(JSON.stringify(outline))
    expect(request).not.toMatch(/内部品牌|未授权目标/)
    expect(() => checkSiteOutline(pages, [...pages].reverse())).toThrow(/页名/)
    const changed = structuredClone(pages)
    changed[0].blocks.pop()
    expect(() => checkSiteOutline(pages, changed)).toThrow(/区块/)
    expect(() => checkSiteOutline(pages, structuredClone(pages))).not.toThrow()
  })
  it('明确的设备页名保留业务示例与待接入项', () => {
    const pages = plan('三页网站：设备概览、设备清单、借用申请。')
    expect(pages[1].blocks[1].items?.[0].label).toBe('投影仪')
    expect(siteOutline(pages, '需登录和审批').requirements).toContain('需另行接入：登录、审批')
    expect(JSON.stringify(pages)).not.toContain('渠道')
  })
  it('显式页数、单页、页面预算与纯导航校验', () => {
    expect(plan('做一个预约页面，包含首屏、预约和常见问题')).toHaveLength(1)
    const two = plan('制作两页摄影预约官网')
    expect(two).toHaveLength(2)
    expect(two[1].blocks.map(b => b.kind)).toContain('booking')
    expect(() => plan('创建6页网站')).toThrow(/5 页/)
    expect(() => buildCreation([{ name: '甲', blocks: two[0].blocks.slice(0, 1) }],
      'pages', doc, current, '', [])).toThrow(/非导航/)
  })
  it.each(['original', 'editorial', 'bold'] as const)('%s 分页收集借用信息并一次撤销、重做', look => {
    const specs = plan('设备管理系统，需要清单和借用申请')
    const { command, pages } = buildCreation(specs, 'pages', doc, current, '项目', [], 'link', look, true, 'act')
    expect(pages.map(p => p.name)).toEqual(['设备概览', '设备清单', '借用申请'])
    expect(pages[2].nodes[1].children[1].form?.fields.map(f => f.label)).toContain('归还日期')
    expect(siteJourney(pages, specs).map(row => row.targets)).toEqual([['借用申请'], ['借用申请'], []])
    const history = createHistory(doc)
    history.dispatch(current.id, command)
    expect(history.doc.pages.slice(1)).toEqual(pages)
    history.undo()
    expect(history.doc).toEqual(doc)
    history.redo()
    validateDesign(history.doc)
  })
  it('排除预约后直达咨询，同名避让与无首屏时的下一页来自实际按钮', () => {
    const specs = plan('为摄影工作室做预约和咨询网站').filter(p => p.name !== '在线预约')
    const { pages } = buildCreation(specs, 'pages', doc, current, '项目', [], 'home', 'bold', false, 'act')
    const journey = siteJourney(pages, specs)
    expect(journey[0]).toEqual({ name: '首页 2', navigation: true, targets: ['联系咨询'] })
    expect(journey[1].targets).toEqual(['联系咨询'])
    expect(JSON.stringify(pages)).not.toContain('在线预约')
  })
})
