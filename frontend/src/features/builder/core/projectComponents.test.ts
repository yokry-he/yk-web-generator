import { describe, expect, it } from 'vitest'
import { businessDocumentQueryIDs } from './businessRepeat'
import { createBuilderFixture } from './fixtures'
import { executeBuilderCommand, findBuilderNode } from './commands'
import { createProjectInstance, expandBusinessPages, expandProjectPage } from './projectComponents'
import { personalSiteComponentRegistry } from '../packages/personal-site/components/registry'
import type { BuilderNode, ProjectComponentDefinition } from './types'

function node(id: string, type: string, children: BuilderNode[] = []): BuilderNode {
  const descriptor = personalSiteComponentRegistry().get(type, 1)!
  return {
    id, componentType: type, kind: descriptor.nodeKind, componentVersion: 1,
    props: structuredClone(descriptor.defaultProps) as BuilderNode['props'], bindings: {}, editor: { locked: false },
    styles: {}, responsive: {}, visibility: { base: true }, effects: [],
    children: Object.hasOwn(descriptor.slots, 'default') ? { default: children } : {},
  }
}

function fixture() {
  const document = createBuilderFixture()
  document.templatePackageId = 'personal-site'
  const heading = node('title', 'content.heading')
  heading.props.text = '商品名称'
  const card = node('original', 'layout.card', [heading])
  const container = node('container', 'layout.container', [card])
  document.pages = [{ ...document.pages[0]!, root: node('root', 'layout.page-root', [node('section', 'layout.section', [container])]) }]
  const definition: ProjectComponentDefinition = {
    name: '商品卡', root: card, fields: [{ key: 'name', label: '商品名称', nodeId: heading.id, property: 'text' }],
  }
  return { document, definition }
}

describe('项目组件', () => {
  it('捕获、撤销、独立覆盖与共享定义更新保留旧快照', () => {
    const { document, definition } = fixture()
    const registry = personalSiteComponentRegistry()
    const saved = executeBuilderCommand(document, registry, {
      type: 'SaveProjectComponent', definitionId: 'card', definition, sourceNodeId: definition.root.id,
    })
    expect(findBuilderNode(saved.document, 'original')?.componentType).toBe('project.instance')
    expect(executeBuilderCommand(saved.document, registry, saved.inverse).document).toEqual(document)
    const second = createProjectInstance('card', 'second')
    second.props.values = JSON.stringify({ name: '第二件商品' })
    const placed = executeBuilderCommand(saved.document, registry, {
      type: 'InsertNode', parentId: 'container', slot: 'default', index: 1, node: second,
    }).document
    const updated = structuredClone(definition)
    updated.root.props.tone = 'accent'
    updated.root.children.default[0]!.props.text = '新默认值'
    const changed = executeBuilderCommand(placed, registry, { type: 'SaveProjectComponent', definitionId: 'card', definition: updated }).document
    function cards(doc: typeof document) {
      const page = expandProjectPage(doc.pages[0]!, doc.projectComponents).page
      return page.root.children.default[0]!.children.default[0]!.children.default.map(card =>
        [card.id, card.props.tone, card.children.default[0]!.props.text])
    }
    expect(cards(changed)).toEqual([['original', 'accent', '新默认值'], ['second', 'accent', '第二件商品']])
    expect(cards(placed)).toEqual([['original', 'surface', '商品名称'], ['second', 'surface', '第二件商品']])
  })

  it('拒绝循环引用与未公开的覆盖字段', () => {
    const { document, definition } = fixture()
    const registry = personalSiteComponentRegistry()
    const saved = executeBuilderCommand(document, registry, { type: 'SaveProjectComponent', definitionId: 'card', definition, sourceNodeId: 'original' }).document
    expect(() => executeBuilderCommand(saved, registry, { type: 'UpdateProps', nodeId: 'original', patch: { values: '{"secret":"x"}' } })).toThrow()
    expect(() => executeBuilderCommand(saved, registry, { type: 'UpdateProps', nodeId: 'original', patch: { values: '{"name":"a","name":"b"}' } })).toThrow()
    const drift = structuredClone(definition)
    drift.root.props.tone = 'accent'
    expect(() => executeBuilderCommand(document, registry, { type: 'SaveProjectComponent', definitionId: 'stale', sourceNodeId: 'original', definition: drift })).toThrow()
    const recursive = { ...definition, root: createProjectInstance('card', 'nested') }
    expect(() => executeBuilderCommand(saved, registry, { type: 'SaveProjectComponent', definitionId: 'card', definition: recursive })).toThrow()
  })
})

describe('按业务查询重复实例', () => {
  const registry = personalSiteComponentRegistry()
  function list(format = 'text') {
    const { document, definition } = fixture()
    const saved = executeBuilderCommand(document, registry, { type: 'SaveProjectComponent', definitionId: 'card', definition, sourceNodeId: 'original' }).document
    const source = findBuilderNode(saved, 'original')!
    source.props.repeat = JSON.stringify({ queryId: 'products', fields: { name: { column: 'amount', format } } })
    return saved
  }
  it('精确格式化价格、复用真实行身份、所有后代仍选择草稿实例', () => {
    const doc = list('cnyCents')
    const render = (rows: Record<string, string>[]) => {
      const projection = expandProjectPage(doc.pages[0]!, doc.projectComponents, { products: rows }, registry)
      return projection.page.root.children.default[0]!.children.default[0]!.children.default.map(n => [n.id, n.children.default[0]!.props.text, projection.owners.get(n.children.default[0]!.id)])
    }
    const rows = [{ id: 'a', amount: '9007199254740993' }, { id: 'b', amount: '12800' }]
    const view = render(rows)
    expect(view.map(x => x.slice(1))).toEqual([['¥90071992547409.93', 'original'], ['¥128.00', 'original']])
    expect(render([...rows].reverse())).toEqual([...view].reverse())
    expect(render([])).toEqual([])
    expect(findBuilderNode(doc, 'original')!.props.repeat).toBeTruthy()
    expect(() => render([{ amount: '1.5' }])).toThrow()
    expect(() => render([{}])).toThrow()
  })
  it('离线页面仅包含映射值，丢弃业务主键和其他查询列', () => {
    const doc = list()
    const pages = expandBusinessPages(doc, { products: [{ id: 'sensitive-key', amount: '目录', privateNote: 'secret-note' }] }, registry)
    expect(JSON.stringify(pages)).toContain('目录')
    expect(JSON.stringify(pages)).not.toMatch(/sensitive-key|secret-note|privateNote|queryId/)
  })

  it('离线导出对普通节点、多个实例共用一次 UTF-8 字节预算', () => {
    const doc = list()
    const instance = findBuilderNode(doc, 'original')!
    instance.styles.custom = { base: '界'.repeat(20000) }
    const second = structuredClone(instance)
    second.id = 'another-list'
    findBuilderNode(doc, 'container')!.children.default.push(second)
    const rows = Array.from({ length: 100 }, () => ({ amount: '目录' }))
    expect(() => expandBusinessPages(doc, { products: rows }, registry)).toThrow(/展开上限/)
  })

  it('重复映射生成的实例同样遵守属性覆盖载荷上限', () => {
    const { document, definition } = fixture()
    const fields: Record<string, { column: string; format: 'text' }> = {}
    for (let i = 0; i < 5; i++) {
      const image = node('photo' + i, 'content.image')
      definition.root.children.default.push(image)
      definition.fields.push({ key: image.id, label: '封面', nodeId: image.id, property: 'src' })
      fields[image.id] = { column: 'photo', format: 'text' }
    }
    const doc = executeBuilderCommand(document, registry, { type: 'SaveProjectComponent', definitionId: 'card', definition, sourceNodeId: 'original' }).document
    const instance = findBuilderNode(doc, 'original')!
    instance.props.repeat = JSON.stringify({ queryId: 'photos', fields })
    const jpeg = 'data:image/jpeg;base64,' + btoa('\xff\xd8\xff' + '\x00'.repeat(48000) + '\xff\xd9')
    expect(() => expandBusinessPages(doc, { photos: [{ photo: jpeg }] }, registry)).toThrow(/覆盖/)
  })

  it('多个页面累计十六个不同的查询，共享查询只计算一次', () => {
    const doc = list()
    const page = doc.pages[0]!
    doc.pages = Array.from({ length: 17 }, (_, i) => {
      const copy = structuredClone(page)
      const instance = copy.root.children.default[0]!.children.default[0]!.children.default[0]!
      instance.props.repeat = JSON.stringify({ queryId: 'q' + (i % 16), fields: { name: { column: 'n', format: 'text' } } })
      return copy
    })
    expect(businessDocumentQueryIDs(doc)).toHaveLength(16)
    const last = doc.pages[16]!.root.children.default[0]!.children.default[0]!.children.default[0]!
    last.props.repeat = JSON.stringify({ queryId: 'other', fields: { name: { column: 'n', format: 'text' } } })
    expect(() => businessDocumentQueryIDs(doc)).toThrow()
  })
  it('拒绝未公开字段与非法重复配置', () => {
    const doc = list()
    for (const repeat of ['{}', '{"queryId":"products","fields":{}}', '{"queryId":"x","queryId":"y","fields":{"name":{"column":"name","format":"text"}}}', '{"queryId":"q","fields":{"secret":{"column":"a","format":"text"}}}']) {
      expect(() => executeBuilderCommand(doc, registry, { type: 'UpdateProps', nodeId: 'original', patch: { repeat } })).toThrow()
    }
  })
})
