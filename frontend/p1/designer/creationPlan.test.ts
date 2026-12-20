import { describe, it, expect } from 'vitest'
import { buildCreation } from './creationLayers'
import { readPlan, referenceData, planRequest, draftPlan, type PageSpec } from './creationPlan'
import { applyCommand, createHistory, makeNode, validateDesign } from './engine'
import { blankPage } from './pages'
import type { DesignDoc } from './model'

const original = blankPage('首页')
const doc: DesignDoc = { schemaVersion: 2, pages: [original] }
const hero = { kind: 'hero', title: '夏日特展', description: '参观指南' }
const raw = (block: unknown) => JSON.stringify({ pages: [{ name: '首页', blocks: [block] }] })
const draft = (prompt: string) => readPlan(draftPlan('pages', prompt, '云山'), 'pages')
describe('可编辑的创作提案', () => {
  it.each(['两个页面', '二页', '2个页面'])('按指定数量草拟%s，示例指标有明确标识', (n) => {
    const pages = draft(n + '，包含运营看板')
    expect(pages).toHaveLength(2)
    const chart = pages[1].blocks.find((b) => b.kind === 'chart')
    expect(chart?.description).toContain('示例数据')
    expect(chart?.items).toHaveLength(3)
  })
  it('预演不写原稿，导航依据勾选页面重新生成，整批只撤销一次', () => {
    const specs = draft('三个页面：首页、产品展示、联系表单，每页添加导航。')
    expect(specs.map((p) => p.name)).toEqual(['首页', '产品展示', '联系表单'])
    const { pages, command } = buildCreation([specs[0], specs[2]], 'pages', doc, original, '云山', [], 'link')
    expect(pages.map((p) => p.name)).toEqual(['首页 2', '联系表单'])
    expect(pages[0].nodes[0].children[1].children.map((n) => n.href)).toEqual(pages.map((p) => '#' + p.id))
    const history = createHistory(doc)
    history.dispatch(original.id, command)
    expect(history.doc.pages[0].nodes[0].href).toBe('#' + pages[0].id)
    expect(history.doc.pages[2].nodes[1].children[1].kind).toBe('form')
    expect(original.nodes).toHaveLength(0)
    history.undo()
    expect(history.doc).toEqual(doc)
    history.redo()
    validateDesign(history.doc)
  })
  it('支持将新页设为访问入口，不覆盖或删除已有页面', () => {
    const { pages, command } = buildCreation(draft('三个页面'), 'pages', doc, original, '云山', [], 'home')
    const created = applyCommand(doc, original.id, command)
    expect(created.pages[0].id).toBe(pages[0].id)
    expect(created.pages[1]).toEqual(original)
  })
  it('区块跟在选区根节点之后，保留原有图层且可再次编辑', () => {
    const one = makeNode('section'),
      title = makeNode('heading')
    one.children.push(title)
    const page = { ...original, nodes: [one, makeNode('text')] }
    const current = { ...doc, pages: [page] }
    const specs = readPlan(raw(hero), 'blocks')
    const { command } = buildCreation(specs, 'blocks', current, page, '云山', [title.id])
    const created = applyCommand(current, page.id, command)
    const heading = created.pages[0].nodes[1].children[1]
    expect(heading.text).toBe(hero.title)
    const edited = applyCommand(created, page.id, { type: 'patch', id: heading.id, patch: { text: '冬季展厅' } })
    expect(edited.pages[0].nodes[1].children[1].text).toBe('冬季展厅')
    expect(page.nodes).toHaveLength(2)
  })
  it.each([
    '首屏、价格方案、产品展示、咨询、常见问题、预约',
    '运营看板与数据表格',
    '四个页面 首页 产品 价格 联系',
  ])('所有本地预设均可通过文档校验 %s', (prompt) => {
    const { command } = buildCreation(draft(prompt), 'pages', doc, original, '云山', [])
    validateDesign(applyCommand(doc, original.id, command))
  })
  it('限制生成规模并原子拒绝超预算页面', () => {
    const full = { ...doc, pages: Array.from({ length: 39 }, (_, i) => blankPage(String(i))).concat(original) }
    expect(() => buildCreation(draft('多页官网'), 'pages', full, original, '云山', [])).toThrow(/40/)
    expect(full.pages.length).toBe(40)
    const specs: PageSpec[] = draft('多页官网')
    expect(() => readPlan(JSON.stringify({ pages: specs }), 'blocks')).toThrow()
  })
  it('选区不包含同级文本、图层 ID、锁定内容或项目数据', () => {
    const page = blankPage('测试')
    const one = makeNode('heading')
    page.nodes = [
      one,
      { ...makeNode('text'), text: '保密内容' },
      { ...makeNode('text'), text: '锁定内容', locked: true },
    ]
    const data = referenceData('selection', { name: '保密项目', goal: '保密目标' }, [page], page, [
      one.id,
      page.nodes[2].id,
    ])
    const prompt = planRequest('blocks', '添加表格', data)
    expect(prompt).toContain(one.text)
    expect(prompt).not.toContain(one.id)
    expect(prompt).not.toMatch(/保密|锁定内容/)
  })
  it.each([
    { kind: 'html' },
    { kind: 'constructor' },
    { href: 'javascript:test' },
    { steps: [] },
    { title: '{{token}}' },
    { description: '<b>加粗</b>' },
    { kind: 'chart', items: [{ label: '月', value: '-1' }] },
    { title: 'a'.repeat(61) },
  ])('拒绝不受信任字段 %j', (patch) => {
    expect(() => readPlan(raw({ ...hero, ...patch }), 'pages')).toThrow()
  })
})
