import { describe, expect, it } from 'vitest'
import { buildCreation } from './creationLayers'
import { readPlan, type BlockType, type PageSpec } from './creationPlan'
import { createHistory, makeNode, validateDesign } from './engine'
import type { DesignDoc, DesignNode } from './model'
import { blankPage } from './pages'

const blocks = (kinds: BlockType[]) => kinds.map((kind) => ({ kind, title: '夏日展览', description: '开放时间' }))
const specs: PageSpec[] = [
  { name: '首页', blocks: blocks(['nav', 'hero', 'features', 'pricing', 'contact']) },
  { name: '展览', blocks: blocks(['nav', 'booking', 'table', 'chart', 'faq']) },
]
const current = blankPage('首页')
const doc: DesignDoc = { schemaVersion: 2, pages: [current] }
const brand = '夏日展览'

// 每次构造都会重新分配 ID；比较语义时按目标页名解析站内链接。
function content(pages: DesignDoc['pages']) {
  const targets = new Map(pages.map((page) => ['#' + page.id, page.name]))
  function read({ id, style, mobile, href, children, form, ...data }: DesignNode): unknown {
    const fields = form?.fields.map(({ id, ...field }) => field)
    return { ...data, form: form && { ...form, fields }, link: href && targets.get(href), children: children.map(read) }
  }
  return pages.map((page) => ({ name: page.name, nodes: page.nodes.map(read) }))
}

describe('创作提案的本地视觉方向', () => {
  it('省略方向与原版一致，不向提案协议添加字段', () => {
    const args = [specs, 'pages', doc, current, brand, []] as const
    const plain = buildCreation(...args)
    const explicit = buildCreation(...args, 'none', 'original')
    expect(plain.pages[0].nodes[1].style).toEqual(explicit.pages[0].nodes[1].style)
    expect(plain.pages[0].nodes[1].style).toMatchObject({ backgroundImage: 'hero', align: 'start' })
    expect(() => readPlan(JSON.stringify({ pages: specs, look: 'bold' }), 'pages')).toThrow(/未知字段/)
  })

  it.each(['editorial', 'bold'] as const)('%s 保留九类区块语义，预览即写入并整批撤销', (look) => {
    const before = structuredClone(specs)
    const original = buildCreation(specs, 'pages', doc, current, brand, [])
    const { pages, command } = buildCreation(specs, 'pages', doc, current, brand, [], 'link', look)
    expect(specs).toEqual(before)
    expect(content(pages)).toEqual(content(original.pages))
    for (const page of pages) {
      expect(page.nodes[0].children[1].children.map((n) => n.href)).toEqual(pages.map((p) => '#' + p.id))
    }
    const [, hero, features, , contact] = pages[0].nodes
    expect(hero.style.align).toBe(look === 'bold' ? 'start' : 'center')
    expect(hero.children[0].style.fontFamily).toBe(look === 'bold' ? 'sans' : 'serif')
    expect(features.children[2].style.columns).toBe(look === 'bold' ? 1 : 3)
    expect(contact.style.columns).toBe(look === 'bold' ? 2 : 0)
    const history = createHistory(doc)
    history.dispatch(current.id, command)
    expect(history.doc.pages.slice(1)).toEqual(pages)
    expect(history.doc.pages[0].nodes[0].href).toBe('#' + pages[0].id)
    history.undo()
    expect(history.doc).toEqual(doc)
    history.redo()
    validateDesign(history.doc)
  })

  it('追加只处理选区顶层后的新节点，单项列表和空说明适配手机', () => {
    const root = makeNode('section')
    root.children.push(makeNode('heading'))
    const page = { ...current, nodes: [root, makeNode('text')] }
    const source = { ...doc, pages: [page, blankPage('详情')] }
    const before = structuredClone(source)
    const plan = readPlan(JSON.stringify({ pages: [{ name: '追加', blocks: [
      { kind: 'nav', title: '目录', description: '' },
      { kind: 'pricing', title: '门票', description: '', items: [{ label: '通票', value: '全天' }] },
      { kind: 'faq', title: '常见问题', description: '' },
    ] }] }), 'blocks')
    const { pages, command } = buildCreation(plan, 'blocks', source, page, brand, [root.children[0].id], 'none', 'bold')
    const [nav, pricing] = pages[0].nodes
    expect(nav.children[1].children[0].href).toBe('#' + page.id)
    expect(pricing.children[1].children[0].mobile?.columns).toBe(1)
    const history = createHistory(source)
    history.dispatch(page.id, command)
    expect(history.doc.pages[0].nodes).toEqual([root, ...pages[0].nodes, page.nodes[1]])
    expect(source).toEqual(before)
    history.undo()
    expect(history.doc).toEqual(before)
  })
})
