import { describe, expect, it } from 'vitest'
import { startDesign, makeBlock } from './presets'
import { bindingCounts, resolveText, variableError } from './variables'
import { blankPage, syncPages } from './pages'
import { createHistory, makeNode, validateDesign } from './engine'
import type { DesignDoc } from './model'
import type { Project } from '../studio'

const project: Project = {
  id: 'one',
  name: '小店',
  kind: '业务应用',
  cover: 'cafe',
  goal: '接待顾客',
  pages: ['首页', '预约日历'],
  roles: [],
  rules: '',
  data: [],
  archived: false,
  favorite: false,
  updated: 1,
  lastOpen: 1,
  version: '',
}

describe('蓝图与多页面设计', () => {
  it('咖啡预约须知使用普通可编辑图层，链接指向本项目的日历', () => {
    const doc = startDesign({ ...project, pages: [...project.pages, '预约须知'] })
    validateDesign(doc)
    const guide = doc.pages[2]!
    expect(guide.nodes[2]!.children).toHaveLength(3)
    expect(guide.nodes[3]!.children[0]!.href).toBe('#' + doc.pages[1]!.id)
  })
  it('旧预约页只升级一次，删除后重进不再自动生成', () => {
    const old: DesignDoc = { schemaVersion: 1, pages: project.pages.map(blankPage) }
    const doc = startDesign({ ...project, design: old })
    expect(doc.schemaVersion).toBe(2)
    expect(doc.pages[1].nodes.map((n) => n.kind)).toEqual(['booking'])
    expect(old.pages[1].nodes).toHaveLength(0)
    const history = createHistory(doc)
    history.dispatch(doc.pages[1].id, { type: 'remove', id: doc.pages[1].nodes[0].id })
    expect(startDesign({ ...project, design: history.doc }).pages[1].nodes).toEqual([])
    expect(startDesign({ ...project, design: old, cover: 'custom' }).pages[1].nodes).toEqual([])
  })
  it('每个预设都是独立、可复制和撤销的普通节点树', () => {
    const doc = startDesign({ ...project, goal: '', cover: 'custom' })
    const h = createHistory(doc)
    const page = doc.pages[0]
    for (const kind of ['hero', 'features', 'contact'] as const) {
      const node = makeBlock(kind, project, h.doc, page)
      h.dispatch(page.id, { type: 'insert', node, to: { parentId: null, index: 0 } })
      h.dispatch(page.id, { type: 'duplicate', id: node.id })
      validateDesign(h.doc)
      h.undo()
    }
    const [contact, features, hero] = h.doc.pages[0].nodes
    expect(contact.children[1].form?.fields).toHaveLength(3)
    expect(features.style.columns).toBe(3)
    expect(features.mobile?.columns).toBe(1)
    expect(hero.children.at(-1)?.href).toBe('#' + doc.pages[1].id)
    expect(bindingCounts(h.doc).get('brand')).toBe(1)
  })
  it('跨页绑定只解析一层纯文本，保留缺失引用和替换字符串中的特殊字符', () => {
    const doc = startDesign(project)
    expect(bindingCounts(doc).get('brand')).toBe(2)
    const rows = [
      { key: 'brand', value: '{{name}} $& <b>' },
      { key: 'name', value: '小林' },
    ]
    expect(resolveText('{{ brand }} / {{name}} / {{missing}}', rows)).toBe('{{name}} $& <b> / 小林 / {{missing}}')
    expect(variableError(rows)).toBe('')
    expect(variableError([...rows, rows[0]])).toBeTruthy()
    expect(variableError([{ key: 'brand', value: '林'.repeat(501) }])).toBeTruthy()
  })
  it('复制模板时独立生成可编辑的导航和页面', () => {
    const a = startDesign(project),
      b = startDesign(project)
    validateDesign(a)
    expect(a.pages[0].nodes[1].children[2].href).toBe('#' + a.pages[1].id)
    expect(b.pages[0].nodes[1].id).not.toBe(a.pages[0].nodes[1].id)
    expect(startDesign({ ...project, design: a })).toBe(a)
  })
  it('空白项目没有预填内容', () => {
    const doc = startDesign({ ...project, goal: '', cover: 'custom', pages: ['首页'] })
    expect(doc.pages[0].nodes).toEqual([])
  })
  it('增删和重排只替换清理链接的路径，保留页面和按钮标识', () => {
    const doc = startDesign(project)
    const [home, calendar] = doc.pages
    const button = home.nodes[1].children[2]
    expect(syncPages(doc, ['关于', '首页'])).toEqual([calendar])
    expect(doc.pages[0].nodes).toEqual([])
    const updated = doc.pages[1]
    expect(updated.id).toBe(home.id)
    expect(updated.nodes[2]).toBe(home.nodes[2])
    expect(updated.nodes[1].children[2].id).toBe(button.id)
    expect(updated.nodes[1].children[2]).not.toHaveProperty('href')
    expect(button.href).toBe('#' + calendar.id)
    validateDesign(doc)
  })
  it('整批替换页面不能删除最后一页的锁定后代，前面已处理的页面和链接也不变', () => {
    const doc = startDesign(project)
    const pages = doc.pages
    pages[1].nodes[1].children[0].locked = true
    const before = structuredClone(doc)
    expect(() => syncPages(doc, ['新首页'])).toThrow(/解锁/)
    expect(doc.pages).toBe(pages)
    expect(doc).toEqual(before)
  })
  it('不能清空页面列表', () => {
    const doc = startDesign(project)
    const pages = doc.pages
    expect(() => syncPages(doc, [])).toThrow(/至少保留一个页面/)
    expect(doc.pages).toBe(pages)
  })
  it.each(['按钮', '祖先区块'])('不能为删除空白页改写锁定的%s，之前可清理的链接也要保留', (lock) => {
    const [home, first, last] = ['首页', '活动', '联系'].map(blankPage)
    const link = { ...makeNode('button'), href: '#' + last.id, locked: lock === '按钮' }
    const section = { ...makeNode('section'), locked: lock === '祖先区块' }
    section.children.push({ ...makeNode('section'), children: [link] })
    home.nodes.push({ ...makeNode('button'), href: '#' + first.id }, section)
    const doc: DesignDoc = { schemaVersion: 1, pages: [home, first, last] }
    const before = structuredClone(doc)
    expect(() => syncPages(doc, ['首页', '关于'])).toThrow(/解锁/)
    expect(doc).toEqual(before)
  })
  it('无关图层的锁不影响增删和重排，保留页仍可被引用', () => {
    const [home, keep, drop] = ['首页', '保留', '移除'].map(blankPage)
    const locked = { ...makeNode('button'), href: '#' + keep.id, locked: true }
    home.nodes.push(locked, { ...makeNode('button'), href: '#' + drop.id })
    const doc: DesignDoc = { schemaVersion: 2, pages: [home, keep, drop] }
    syncPages(doc, ['保留', '新增', '首页'])
    expect(doc.pages[0]).toBe(keep)
    expect(doc.pages[2].nodes[0]).toBe(locked)
    expect(locked.href).toBe('#' + keep.id)
    expect(doc.pages[2].nodes[1]).not.toHaveProperty('href')
    validateDesign(doc)
  })
  it.each([1, 40])('允许整批替换 %i 页，不触发引擎的页面数量限制', (count) => {
    const pages = Array.from({ length: count }, (_, i) => blankPage('旧页' + i))
    const names = pages.map((_, i) => '新页' + i)
    const doc: DesignDoc = { schemaVersion: 1, pages }
    syncPages(doc, names)
    expect(doc.pages.map((page) => page.name)).toEqual(names)
    expect(doc.schemaVersion).toBe(1)
    validateDesign(doc)
  })
  it('保存边界后的编辑可以单独撤销', () => {
    const page = blankPage('首页'),
      node = makeNode('text')
    page.nodes.push(node)
    const doc: DesignDoc = { schemaVersion: 1, pages: [page] }
    const h = createHistory(doc)
    const change = (text: string) => h.dispatch(page.id, { type: 'patch', id: node.id, patch: { text } }, node.id)
    change('春')
    change('春日')
    h.endGroup()
    change('夏天')
    h.undo()
    expect(h.doc.pages[0].nodes[0].text).toBe('春日')
    h.undo()
    expect(h.doc).toBe(doc)
  })
})
