import { expect, it } from 'vitest'
import { exportComponent, parseComponent, planComponentImport } from './componentFile'
import { createHistory, makeNode, validateDesign } from './engine'
import { makeInstance, resolveInstance } from './instances'
import { mediaReferences, webpPrefix } from './media'
import type { DesignDoc, DesignNode } from './model'
import { blankPage } from './pages'
import { blockOptions, makeBlock } from './presets'
import { makeWidget } from './widgets'

function fixture() {
  const image = { id: 'upload-' + crypto.randomUUID(), src: webpPrefix + 'AAAA', favorite: false, name: '插图' }
  const title = makeNode('heading')
  const caption = makeNode('text')
  const source: DesignNode = {
    ...makeNode('section'), reusable: true, children: [title, caption],
    componentProps: [{ id: 'p', name: '标题', targetId: title.id, kind: 'text' }],
    variants: [{ id: 'v', name: '亮色', style: { background: '#ffcc33' } }],
    tokenRefs: [{ field: 'color', tokenId: 't' }],
  }
  const instance = {
    ...makeInstance(source), variantId: 'v', propValues: [{ id: 'p', value: '{{brand}}' }],
    textOverrides: [{ id: caption.id, text: '{{topic}}' }],
  }
  const destination = blankPage('关于')
  const details = { ...makeNode('section'), hidden: true, mobile: { backgroundImage: image.id } }
  const button: DesignNode = {
    ...makeNode('button'), steps: [
      { action: 'show', target: details.id, condition: { sectionId: details.id, state: 'hidden' } },
      { action: 'notice', target: '已打开' }, { action: 'navigate', target: destination.id },
    ],
  }
  const slides = makeWidget('carousel')
  slides.widget!.items[0].asset = image.id
  const root: DesignNode = {
    ...makeNode('section'), reusable: true, allowNested: true, text: '{{ brand }}',
    variants: [{ id: 'v', name: '深色', style: { background: '#000000' } }],
    componentProps: [{ id: 'p', name: '显隐', targetId: details.id, kind: 'visible' }],
    children: [button, details, instance, makeInstance(source), slides, makeNode('form'),
      { ...makeNode('button'), href: '#' + destination.id }, { ...makeNode('button'), toggleTarget: details.id }],
  }
  const doc: DesignDoc = {
    schemaVersion: 2, pages: [
      { ...blankPage('首页'), nodes: [root] },
      { ...destination, nodes: [source, { ...makeNode('text'), text: '无关文案' }] },
    ],
    media: [image, { ...image, id: 'upload-' + crypto.randomUUID(), name: '无关图片' }],
    variables: [{ key: 'brand', value: '旧品牌' }, { key: 'topic', value: '标题' }, { key: 'other', value: '无关变量' }],
    styleTokens: [{ id: 't', kind: 'color', value: '#146752', name: '主色' }],
  }
  return { doc, root, destination, image }
}

it('跨项目保留前向引用、作用域、变体与三类依赖，预检不修改文档，导入一次撤销', () => {
  const { doc, root, destination, image } = fixture()
  const text = exportComponent(doc, root.id)
  expect(text).not.toContain('无关')
  const file = parseComponent(text)
  const page = { ...blankPage('目标'), nodes: [{ ...makeNode('text'), text: '{{topic}}' }] }
  const target: DesignDoc = {
    schemaVersion: 2, pages: [page], media: [{ ...image, src: webpPrefix + 'AQID' }],
    variables: [{ key: 'brand', value: '本地品牌' }],
    styleTokens: [{ id: 't', kind: 'radius', value: 6, name: '主色' }],
  }
  const history = createHistory(target)
  expect(() => planComponentImport(target, page, file, new Map())).toThrow(/关于/)
  const plan = planComponentImport(target, page, file, new Map([[destination.id, page.id]]))
  expect(history.doc).toBe(target)
  expect(plan.changes).toHaveLength(4)
  history.dispatch(page.id, plan.command)
  expect(history.doc).toEqual(plan.next)
  const [, main, folder] = history.doc.pages[0].nodes
  const [button, details, instance, second, slides, form, link, toggle] = main.children
  expect(folder.hidden).toBe(true)
  expect(folder.children).toHaveLength(1)
  const source = folder.children[0]
  expect(main.id).not.toBe(root.id)
  expect(main.text).toBe('{{brand_2}}')
  expect(main.componentProps![0].targetId).toBe(details.id)
  expect(main.componentProps![0].id).not.toBe(source.componentProps![0].id)
  expect(main.variants![0].id).not.toBe(instance.variantId)
  expect(second.sourceId).toBe(source.id)
  expect(instance.sourceId).toBe(source.id)
  expect(instance.variantId).toBe(source.variants![0].id)
  const resolved = resolveInstance(instance, source)
  expect(resolved.style.background).toBe('#ffcc33')
  expect(resolved.children.map((n) => n.text)).toEqual(['{{brand_2}}', '{{topic_2}}'])
  expect(history.doc.variables?.[0].value).toBe('本地品牌')
  expect(source.tokenRefs![0].tokenId).toBe(history.doc.styleTokens![1].id)
  expect(history.doc.styleTokens![1].name).toBe('主色_2')
  expect(details.mobile?.backgroundImage).not.toBe(image.id)
  expect(slides.widget!.items[0].asset).toBe(history.doc.media![1].id)
  expect(mediaReferences(history.doc).get(history.doc.media![1].id)).toBe(2)
  expect(form.form!.fields[0].id).not.toBe(root.children[5].form!.fields[0].id)
  expect(toggle.toggleTarget).toBe(details.id)
  expect(link.href).toBe('#' + page.id)
  expect(button.steps).toEqual([
    { action: 'show', target: details.id, condition: { sectionId: details.id, state: 'hidden' } },
    { action: 'notice', target: '已打开' }, { action: 'navigate', target: page.id },
  ])
  history.undo()
  expect(history.doc).toBe(target)
  expect(history.canUndo).toBe(false)
  history.redo()
  expect(history.doc).toEqual(plan.next)
  expect(file.root).toEqual(root)
})

it('相同资源直接复用，项目容量限制在写入前生效', () => {
  const { doc, root, destination } = fixture()
  const file = parseComponent(exportComponent(doc, root.id))
  const plan = () => planComponentImport(doc, destination, file, new Map([[destination.id, destination.id]]))
  const { next } = plan()
  expect(next.media).toBe(doc.media)
  expect(next.variables).toBe(doc.variables)
  expect(next.styleTokens).toBe(doc.styleTokens)
  doc.variables = Array.from({ length: 40 }, (_, i) => ({ key: 'v' + i, value: '' }))
  expect(plan).toThrow(/40 个变量/)
})

it('拒绝外部交互、缺失依赖、脚本、无关数据、伪造指令和超限文件', () => {
  const { doc, root } = fixture()
  const text = exportComponent(doc, root.id)
  const invalid = (alter: (design: DesignDoc, node: DesignNode) => void) => {
    const file = JSON.parse(text)
    alter(file.design, file.design.pages[0].nodes[0])
    expect(() => parseComponent(JSON.stringify(file))).toThrow()
  }
  invalid((design) => { design.variables = [] })
  invalid((design) => { design.media = [] })
  invalid((design) => { design.styleTokens = [] })
  invalid((design) => { design.pages[0].nodes.push(makeNode('text')) })
  invalid((design) => { design.variables!.push({ key: 'unused', value: '干扰' }) })
  invalid((_, node) => { node.children[6].href = 'javascript:alert(1)' })
  invalid((_, node) => { node.children[6].href = 'https://example.org' })
  invalid((_, node) => { node.text = '<script>alert(1)</script>' })
  invalid((_, node) => { Object.assign(node, { onClick: 'alert(1)' }) })
  invalid((_, node) => { node.children[2].sourceId = node.id })
  expect(() => parseComponent(text.replace('"version":1', '"version":2'))).toThrow(/版本/)
  expect(() => parseComponent(text.replace('"version":1', '"version":1,"command":{}'))).toThrow(/版本/)
  expect(() => parseComponent('中'.repeat(350000))).toThrow(/MiB/)
  const other = makeNode('section')
  doc.pages[0].nodes.push(other)
  root.children[7].toggleTarget = other.id
  expect(() => exportComponent(doc, root.id)).toThrow(/组件外/)
})

it.each(blockOptions)('$title 生成可独立编辑和重复插入的图层树', ({ kind, title }) => {
  const page = blankPage('首页')
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  const history = createHistory(doc)
  for (let index = 0; index < 2; index++) {
    const node = makeBlock(kind, { name: '品牌', goal: '目标' }, doc, page)
    expect(node.text).toBe(title)
    expect(node.children.length).toBeGreaterThan(1)
    if (node.style.columns) expect(node.mobile?.columns).toBe(1)
    history.dispatch(page.id, { type: 'insert', node, to: { parentId: null, index } })
  }
  validateDesign(history.doc)
  history.undo()
  history.undo()
  expect(history.doc).toBe(doc)
})
