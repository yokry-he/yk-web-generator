import { describe, expect, it } from 'vitest'
import { applyCommand, createHistory, findNode, makeNode, validateDesign, validateVariables } from './engine'
import type { Command, DesignDoc, DesignNode, FormConfig, NodeKind, NodePatch, NodeStyle } from './model'

function node(id: string, kind: NodeKind = 'text', children: DesignNode[] = []): DesignNode {
  return { id, kind, text: id, style: {}, children }
}

function design(nodes = [node('a'), node('b'), node('c')]): DesignDoc {
  return {
    schemaVersion: 1,
    pages: [
      { id: 'p', name: '首页', nodes },
      { id: 'q', name: '关于', nodes: [node('other')] },
    ],
  }
}

function patch(patch: NodePatch, id = 'a'): Command {
  return { type: 'patch', id, patch }
}

function move(id: string, index: number, parentId: string | null = null): Command {
  return { type: 'move', id, to: { parentId, index } }
}

function nested(depth: number): DesignNode {
  let tree = node('leaf')
  for (let i = 1; i < depth; i++) tree = node('s' + i, 'section', [tree])
  return tree
}

describe('设计文档契约', () => {
  it('默认节点有独立的 UUID、内容、样式与子列表', () => {
    const kinds: NodeKind[] = ['section', 'heading', 'text', 'image', 'button', 'form', 'booking', 'divider']
    const nodes = kinds.map(makeNode)
    for (const item of nodes) {
      expect(item.id).toMatch(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i)
      expect(item.text.trim()).not.toBe('')
    }
    expect(nodes[3].asset).toBe('forest')
    expect(nodes[4].href).toBe('#')
    expect(nodes[5].form?.fields.map(({ label, kind }) => [label, kind])).toEqual([
      ['姓名', 'text'],
      ['邮箱', 'email'],
      ['留言', 'textarea'],
    ])
    expect(makeNode('form').form!.fields[0]).not.toBe(nodes[5].form!.fields[0])
    expect(makeNode('text').style).not.toBe(nodes[2].style)
    expect(makeNode('text').children).not.toBe(nodes[2].children)
    validateDesign(design(nodes))
  })

  it('页面、名称和全局 ID 均有约束', () => {
    const pages = Array.from({ length: 40 }, (_, i) => ({ id: 'p' + i, name: '页面' + i, nodes: [] }))
    validateDesign({ schemaVersion: 1, pages })
    validateDesign({ schemaVersion: 2, pages })
    for (const value of [
      null,
      {},
      { ...design(), schemaVersion: 3 },
      { ...design(), schemaVersion: '1' },
      { schemaVersion: 1, pages: [] },
      { schemaVersion: 1, pages: [...pages, { id: 'more', name: '额外', nodes: [] }] },
      ...[{ id: '' }, { id: 'p' }, { name: ' ' }, { name: ' 首页 ' }, { nodes: {} }].map((overrides) => ({
        schemaVersion: 1,
        pages: [design().pages[0], { ...design().pages[1], ...overrides }],
      })),
      design([node(' ')]),
      design([node('p')]),
      design([node('other')]),
      design([node('a'), node('group', 'section', [node('a')])]),
    ])
      expect(() => validateDesign(value)).toThrow(Error)
  })

  it('只允许区块嵌套；根节点计为第一层，数量跨页面累加', () => {
    validateDesign(design([nested(10)]))
    expect(() => validateDesign(design([nested(11)]))).toThrow()
    const many = Array.from({ length: 999 }, (_, i) => node(String(i)))
    validateDesign(design(many))
    expect(() => validateDesign(design([...many, node('extra')]))).toThrow()
    const cycle = node('loop', 'section')
    cycle.children.push(cycle)
    expect(() => findNode([cycle], 'missing')).toThrow('节点最多嵌套 10 层')
    for (const bad of [
      cycle,
      node('leaf', 'button', [node('nested')]),
      { ...node('x'), kind: 'script' },
      { ...node('x'), text: 1 },
      { ...node('x'), children: null },
      { ...node('x'), style: [] },
      { ...node('x'), mobile: null },
      { ...node('x'), html: '<script>' },
    ])
      expect(() => validateDesign(design([bad as DesignNode]))).toThrow(Error)
  })

  it('桌面和移动端校验一致，数值边界闭合', () => {
    const style: NodeStyle = {
      direction: 'row',
      align: 'stretch',
      justify: 'space-between',
      weight: 700,
      textAlign: 'right',
      color: '#aB00CE',
      background: '#000000',
      backgroundImage: 'forest',
      width: 1,
      fontSize: 10,
      radius: 0,
      padding: 0,
      gap: 0,
      minHeight: 0,
      columns: 0,
      borderWidth: 0,
      borderColor: '#aabbCC',
      shadow: 'none',
    }
    const mobile: NodeStyle = {
      width: 100,
      fontSize: 128,
      radius: 200,
      padding: 200,
      gap: 200,
      minHeight: 1600,
      columns: 6,
      borderWidth: 12,
      shadow: 'md',
    }
    validateDesign(design([{ ...node('a'), style, mobile }]))
    validateDesign(design([{ ...node('a'), style: { shadow: 'sm' } }]))
    for (const invalid of [
      { columns: -1 },
      { columns: 7 },
      { columns: 1.5 },
      { borderWidth: -1 },
      { borderWidth: 13 },
      { borderWidth: 0.5 },
      { borderColor: '#fff' },
      { shadow: 'lg' },
      { width: 0 },
      { width: 101 },
      { fontSize: 9 },
      { fontSize: 129 },
      { radius: -1 },
      { padding: 201 },
      { gap: NaN },
      { minHeight: Infinity },
      { minHeight: 1601 },
      { weight: '400' },
      { align: 'left' },
      { justify: 'stretch' },
      { direction: 'grid' },
      { textAlign: 'start' },
      { color: '#fff' },
      { background: 'url(x)' },
      { backgroundImage: '../a' },
      { position: 'fixed' },
      { constructor: 1 },
      JSON.parse('{"__proto__":1}'),
    ]) {
      for (const key of ['style', 'mobile']) {
        expect(() => validateDesign(design([{ ...node('a'), [key]: invalid }]))).toThrow()
      }
    }
  })

  it('变量键区分大小写，值按码点计数，空表与旧文档均可读取', () => {
    const key = 'A' + '_9'.repeat(15) + '0'
    const value = '𠀀'.repeat(500)
    const variables = Array.from({ length: 40 }, (_, i) => ({ key: 'v' + i, value: '' }))
    validateVariables([])
    validateVariables([{ key: 'constructor', value: '' }])
    validateDesign({ ...design(), variables })
    validateDesign({
      ...design(),
      variables: [
        { key, value },
        { key: key.toLowerCase(), value },
      ],
    })
    for (const invalid of [
      null,
      {},
      [...variables, { key, value }],
      [null],
      [{ key }],
      [{ key, value: 1 }],
      [{ key, value: value + '字' }],
      [{ key, value, extra: true }],
      [
        { key, value },
        { key, value: '' },
      ],
      ...['', '1a', '_a', 'a-b', 'a b', '中文', key + '0'].map((key) => [{ key, value }]),
    ]) {
      expect(() => validateVariables(invalid)).toThrow(Error)
      expect(() => validateDesign({ ...design(), variables: invalid })).toThrow()
    }
  })

  it('表单配置仅表单必填；字段数量、标识、类型和文案都须有效', () => {
    const field = { id: 'f', kind: 'text' as const, required: false, label: '𠀀'.repeat(40) }
    const valid = { fields: [field], submit: '𠀀'.repeat(20), success: '𠀀'.repeat(200) }
    const fields = Array.from({ length: 8 }, (_, i) => ({ ...field, id: String(i) }))
    const formNode = (form: unknown) => ({ ...node('f', 'form'), form }) as DesignNode
    validateDesign(design([formNode(valid)]))
    validateDesign(design([formNode({ ...valid, fields })]))
    expect(() => validateDesign(design([{ ...node('a'), form: valid }]))).toThrow()
    for (const form of [
      undefined,
      null,
      {},
      { ...valid, extra: true },
      { ...valid, submit: ' ' },
      { ...valid, success: '\t' },
      { ...valid, submit: valid.submit + '字' },
      { ...valid, success: valid.success + '字' },
      ...[null, [], [...fields, field], [field, { ...field }]].map((fields) => ({ ...valid, fields })),
      ...[
        { id: ' ' },
        { label: ' ' },
        { label: field.label + '字' },
        { label: 1 },
        { kind: 'number' },
        { kind: undefined },
        { required: undefined },
        { required: 1 },
        { extra: true },
      ].map((bad) => ({ ...valid, fields: [{ ...field, ...bad }] })),
    ])
      expect(() => validateDesign(design([formNode(form)]))).toThrow()
  })

  it('只允许按钮切换同页的容器，前向引用和空串有效，备用链接仍需校验', () => {
    const button = { ...node('b', 'button'), href: '#q', toggleTarget: 's' }
    const section = { ...node('s', 'section'), hidden: false }
    validateDesign(design([button, section]))
    validateDesign(design([{ ...button, toggleTarget: '' }]))
    const crossPage = design([button])
    crossPage.pages[1].nodes.push(section)
    expect(() => validateDesign(crossPage)).toThrow()
    for (const bad of [
      { ...button, kind: 'text', href: undefined },
      { ...button, hidden: false },
      { ...button, href: 'javascript:1' },
      { ...button, toggleTarget: null },
      { ...button, toggleTarget: 'b' },
      { ...button, toggleTarget: 'missing' },
      { ...node('t'), toggleTarget: '' },
      { ...node('t', 'section'), hidden: 0 },
    ])
      expect(() => validateDesign(design([bad as DesignNode, section]))).toThrow()
  })

  it('图片引用只能使用本地素材键', () => {
    for (const asset of ['https://a.test/p', 'data:image/png;base64,AA', '../a', '/x', 'url(x)', '__proto__']) {
      expect(() => validateDesign(design([{ ...node('a', 'image'), asset }]))).toThrow()
    }
  })

  it('链接只允许空值、占位、站内、HTTPS 和邮件地址', () => {
    const check = (href: string) => validateDesign(design([{ ...node('a', 'button'), href }]))
    for (const href of [
      '',
      '#',
      '#other',
      '/',
      '/项目?a=1#x',
      'https://example.com/a',
      'mailto:hi+tag@example.com',
    ]) {
      check(href)
    }
    for (const href of [
      '#other/host',
      '//host',
      '/\\host',
      '/\t/host',
      'javascript:alert(1)',
      'data:text/html,1',
      'http://a.test',
      'https:',
      'https:///host',
      'https://u:p@host',
      'mailto:',
      'mailto:a@b.com%0d%0aCc:c',
    ])
      expect(() => check(href)).toThrow()
  })
})

describe('不可变命令', () => {
  it('只复制修改路径，两套样式分别整体替换，并隔离命令对象', () => {
    const a = { ...node('a'), style: { width: 30 }, mobile: { gap: 2 } }
    const root = node('group', 'section', [a, node('b')])
    const doc = design([root, node('c')])
    const style = { padding: 12 }
    const mobile = { width: 100 }
    const next = applyCommand(doc, 'p', patch({ style, mobile, text: '' }))
    style.padding = mobile.width = 1
    const nodes = next.pages[0].nodes
    const changed = findNode(nodes, 'a')!
    expect(changed.style).toEqual({ padding: 12 })
    expect(changed.mobile).toEqual({ width: 100 })
    expect(changed.text).toBe('')
    expect(changed.children).toBe(a.children)
    expect(nodes[0]).not.toBe(root)
    expect(nodes[0].children[1]).toBe(root.children[1])
    expect(nodes[1]).toBe(doc.pages[0].nodes[1])
    expect(next.pages[1]).toBe(doc.pages[1])
    expect(findNode(nodes, 'other')).toBeUndefined()
    expect(a.style).toEqual({ width: 30 })
    expect(a.mobile).toEqual({ gap: 2 })
  })

  it('插入隔离外部引用，复制紧邻原件且递归生成新 ID，删除移除整棵子树', () => {
    const tree = node('group', 'section', [{ ...node('child'), mobile: { gap: 1 } }])
    const inserted = applyCommand(design(), 'p', { type: 'insert', node: tree, to: { parentId: null, index: 1 } })
    tree.children[0].mobile!.gap = 9
    const original = inserted.pages[0].nodes[1]
    expect(original.children[0].mobile!.gap).toBe(1)
    const copied = applyCommand(inserted, 'p', { type: 'duplicate', id: 'group' })
    const clone = copied.pages[0].nodes[2]
    expect(clone.id).not.toBe(original.id)
    expect(clone.children[0].id).not.toBe('child')
    expect(clone.children[0].mobile).not.toBe(original.children[0].mobile)
    expect(clone.style).not.toBe(original.style)
    const removed = applyCommand(copied, 'p', { type: 'remove', id: 'group' })
    expect(removed.pages[0].nodes[1]).toBe(clone)
    expect(findNode(removed.pages[0].nodes, 'child')).toBeUndefined()
    validateDesign(copied)
  })

  it('按删除前的空隙移动，跨层时不会因父级下标变化而错位', () => {
    const doc = design()
    const after = applyCommand(doc, 'p', move('a', 3))
    expect(after.pages[0].nodes.map((n) => n.id)).toEqual(['b', 'c', 'a'])
    expect(applyCommand(after, 'p', move('a', 0))).toEqual(doc)
    for (const index of [1, 2]) expect(applyCommand(doc, 'p', move('b', index))).toBe(doc)
    const group = node('group', 'section', [node('b')])
    const initial = design([node('a'), group])
    const inside = applyCommand(initial, 'p', move('a', 1, 'group'))
    expect(inside.pages[0].nodes[0].children).toEqual([group.children[0], initial.pages[0].nodes[0]])
    expect(applyCommand(inside, 'p', move('a', 0))).toEqual(initial)
  })

  it('嵌套列表的每个原始槽位都有稳定语义，移动保留节点身份', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => node(id))
    const group = node('group', 'section', items)
    const doc = design([group])
    for (const item of items) {
      for (let slot = 0; slot <= items.length; slot++) {
        const expected = [
          ...items.slice(0, slot).filter((n) => n !== item),
          item,
          ...items.slice(slot).filter((n) => n !== item),
        ]
        const next = applyCommand(doc, 'p', move(item.id, slot, 'group'))
        const children = next.pages[0].nodes[0].children
        expect(children).toHaveLength(items.length)
        expected.forEach((original, i) => expect(children[i]).toBe(original))
      }
    }
    expect(items.map((n) => n.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('拒绝越界、跨页、循环、非法补丁和运行时伪造的命令', () => {
    const doc = design([node('a', 'section', [node('b', 'section')]), node('c')])
    const before = structuredClone(doc)
    for (const command of [
      move('a', 0, 'a'),
      move('a', 0, 'b'),
      move('a', 0, 'c'),
      move('b', 0, 'other'),
      move('a', -1),
      move('a', 1.5),
      move('a', 3),
      move('other', 0),
      { type: 'insert', node: node('other'), to: { parentId: null, index: 0 } },
      { type: 'patch', id: 'a', patch: { children: [] } },
      { type: 'patch', id: 'a', patch: { id: 'new' } },
      { type: 'unknown', id: 'a' },
      patch({ style: { width: 0 } }),
    ])
      expect(() => applyCommand(doc, 'p', command as Command)).toThrow(Error)
    expect(() => applyCommand(doc, 'missing', move('a', 1))).toThrow()
    expect(doc).toEqual(before)
  })
})

describe('页面、变量与交互', () => {
  const to = { parentId: null, index: 0 }
  function linked() {
    const inside = { ...node('link', 'button'), href: '#p', toggleTarget: 'inner' }
    const outside = { ...node('more', 'button'), href: '#q', toggleTarget: 'otherSection' }
    const tree = node('root', 'section', [
      node('row', 'section', [inside, outside]),
      { ...node('inner', 'section'), hidden: true },
    ])
    return design([tree, node('otherSection', 'section')])
  }

  it('插入和补丁隔离表单字段，等值补丁复用快照，错误输入先于等值判断被拒绝', () => {
    const form = makeNode('form')
    const doc = applyCommand(design(), 'p', { type: 'insert', node: form, to })
    const original = doc.pages[0].nodes[0].form!
    const config: FormConfig = form.form!
    expect(applyCommand(doc, 'p', patch({ form: config }, form.id))).toBe(doc)
    config.fields[0].label = '昵称'
    const next = applyCommand(doc, 'p', patch({ form: config }, form.id))
    config.fields[0].label = '外部修改'
    expect(original.fields[0].label).toBe('姓名')
    expect(next.pages[0].nodes[0].form!.fields[0].label).toBe('昵称')
    const copy = applyCommand(next, 'p', { type: 'duplicate', id: form.id }).pages[0].nodes[1]
    expect(copy.form!.fields[0]).not.toBe(next.pages[0].nodes[0].form!.fields[0])
    const malformed = { ...original, extra: true }
    for (const value of [undefined, malformed, { ...original, fields: [] }])
      expect(() => applyCommand(doc, 'p', patch({ form: value }, form.id))).toThrow()
  })

  it('区块副本重映射内部目标，保留外部目标，删除子树只清理指向它的按钮', () => {
    const doc = linked()
    const next = applyCommand(doc, 'p', { type: 'duplicate', id: 'root' })
    const [original, copy, sibling] = next.pages[0].nodes
    const [internal, external] = copy.children[0].children
    expect(internal.toggleTarget).toBe(copy.children[1].id)
    expect(internal.href).toBe('#p')
    expect(external.toggleTarget).toBe('otherSection')
    expect(copy.children[1].hidden).toBe(true)
    const button = { ...node('trigger', 'button'), toggleTarget: 'inner', href: '#q' }
    const inserted = applyCommand(next, 'p', {
      type: 'insert',
      node: button,
      to: { parentId: sibling.id, index: 0 },
    })
    const removed = applyCommand(inserted, 'p', { type: 'remove', id: original.id })
    expect(removed.pages[0].nodes[0]).toBe(copy)
    expect(findNode(removed.pages[0].nodes, 'trigger')).toMatchObject({ toggleTarget: '', href: '#q' })
    expect(findNode(inserted.pages[0].nodes, 'trigger')!.toggleTarget).toBe('inner')
    expect(removed.pages[1]).toBe(doc.pages[1])
    validateDesign(removed)
  })

  it('复制页面紧邻原页，跨根重定向目标和自链接；删除页面只解除精确匹配的链接', () => {
    const doc = linked()
    const next = applyCommand(doc, 'q', { type: 'duplicatePage', id: 'p', name: '副本' })
    const [home, copy, about] = next.pages
    expect(home).toBe(doc.pages[0])
    expect(about).toBe(doc.pages[1])
    const [internal, external] = copy.nodes[0].children[0].children
    expect(internal).toMatchObject({ href: '#' + copy.id, toggleTarget: copy.nodes[0].children[1].id })
    expect(external).toMatchObject({ href: '#q', toggleTarget: copy.nodes[1].id })
    validateDesign(next)
    const removed = applyCommand(next, 'q', { type: 'removePage', id: 'q' })
    for (const page of removed.pages) {
      const [self, other] = page.nodes[0].children[0].children
      expect(self.href).toBe('#' + page.id)
      expect(other.href).toBeUndefined()
      expect(other.toggleTarget).toBe(page.nodes[1].id)
    }
    expect(external.href).toBe('#q')
    expect(removed.pages[1].nodes[1]).toBe(copy.nodes[1])
  })

  it('页面追加隔离外部引用，移动使用最终下标，同名或原位不产生修改', () => {
    const page = { id: 'r', name: '联系', nodes: [makeNode('form')] }
    const doc = applyCommand(design(), 'p', { type: 'addPage', page })
    page.name = '新名字'
    page.nodes[0].form!.fields.length = 0
    expect(doc.pages[2].name).toBe('联系')
    expect(doc.pages[2].nodes[0].form!.fields).toHaveLength(3)
    expect(applyCommand(doc, 'p', { type: 'renamePage', id: 'q', name: '关于' })).toBe(doc)
    for (const [i, source] of doc.pages.entries()) {
      for (const index of [0, 1, 2]) {
        const next = applyCommand(doc, 'p', { type: 'movePage', id: source.id, index })
        expect(next.pages[index]).toBe(source)
        expect(next.pages.filter((p) => p !== source)).toEqual(doc.pages.filter((p) => p !== source))
        if (i === index) expect(next).toBe(doc)
      }
    }
  })
})

describe('编辑历史', () => {
  it('多张空白页合并操作按页面标识区分，同名替换仍可撤销', () => {
    const doc = design([])
    doc.pages[1].nodes = []
    const history = createHistory(doc)
    history.dispatch('p', { type: 'removePage', id: 'q' }, 'pages')
    history.dispatch('p', { type: 'addPage', page: { id: 'r', name: '关于', nodes: [] } }, 'pages')
    expect(history.doc.pages[1].id).toBe('r')
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('满 40 页后拒绝新增和复制，删除再添加可恢复至上限', () => {
    const pages = Array.from({ length: 40 }, (_, i) => ({ id: 'p' + i, name: '页面' + i, nodes: [] }))
    const history = createHistory({ schemaVersion: 2, pages })
    const add: Command = { type: 'addPage', page: { id: 'extra', name: '更多', nodes: [] } }
    expect(() => history.dispatch('p0', add)).toThrow()
    expect(() => history.dispatch('p0', { type: 'duplicatePage', id: 'p1', name: '更多' })).toThrow()
    expect(history.canUndo).toBe(false)
    history.dispatch('p0', { type: 'removePage', id: 'p1' })
    history.dispatch('p0', add)
    expect(history.doc.pages).toHaveLength(40)
    validateDesign(history.doc)
  })

  it.each([1, 2] as const)(
    '版本 %i 保留变量、页数、名称、顺序及页面身份，合并回原值时恢复快照',
    (schemaVersion) => {
      const initial = { ...design(), schemaVersion }
      const history = createHistory(initial)
      const variables = [{ key: 'Name', value: '光' }]
      history.dispatch('p', { type: 'variables', variables }, 'value')
      variables[0].value = '光影'
      expect(history.doc.variables![0].value).toBe('光')
      history.dispatch('p', { type: 'variables', variables }, 'value')
      const saved = history.doc
      history.dispatch('p', { type: 'variables', variables: structuredClone(variables) })
      expect(history.doc).toBe(saved)
      history.undo()
      expect(history.doc).toBe(initial)
      history.redo()
      expect(history.doc).toBe(saved)
      history.dispatch('p', { type: 'renamePage', id: 'p', name: '主' }, 'name')
      history.dispatch('p', { type: 'renamePage', id: 'p', name: '主页' }, 'name')
      expect(history.doc.pages[0].name).toBe('主页')
      history.dispatch('p', { type: 'renamePage', id: 'p', name: '首页' }, 'name')
      expect(history.doc).toBe(saved)
      const page = { id: 'r', name: '联系', nodes: [] }
      history.dispatch('p', { type: 'addPage', page }, 'pages')
      history.dispatch('p', { type: 'duplicatePage', id: 'r', name: '副本' }, 'pages')
      const snapshot = history.doc
      expect(snapshot.pages).toHaveLength(4)
      expect(snapshot.schemaVersion).toBe(schemaVersion)
      history.undo()
      expect(history.doc).toBe(saved)
      history.redo()
      expect(history.doc).toBe(snapshot)
      history.dispatch('p', { type: 'movePage', id: 'r', index: 3 }, 'pages')
      history.dispatch('p', { type: 'removePage', id: 'r' }, 'pages')
      expect(history.doc.pages.map((page) => page.name)).toEqual(['首页', '关于', '副本'])
      history.undo()
      expect(history.doc).toBe(snapshot)
    },
  )

  it('区块显隐与按钮切换可撤销，清空目标保留备用链接，变量合并回空表不产生空历史', () => {
    const doc = design([node('s', 'section'), { ...node('b', 'button'), href: '#q' }])
    const history = createHistory(doc)
    history.dispatch('p', { type: 'variables', variables: [{ key: 'A', value: '' }] }, 'v')
    history.dispatch('p', { type: 'variables', variables: [] }, 'v')
    expect(history.doc).toBe(doc)
    history.dispatch('p', patch({ hidden: true }, 's'))
    history.dispatch('p', patch({ toggleTarget: 's' }, 'b'))
    const active = history.doc
    expect(active.pages[0].nodes[0].hidden).toBe(true)
    history.dispatch('p', patch({ toggleTarget: '' }, 'b'))
    expect(history.doc.pages[0].nodes[1]).toMatchObject({ toggleTarget: '', href: '#q' })
    history.undo()
    expect(history.doc).toBe(active)
    expect(active.pages[0].nodes[1].toggleTarget).toBe('s')
  })

  it('无效页面操作、变量、引用和循环输入不影响快照或重做', () => {
    const doc = design([node('a', 'button')])
    doc.pages[1].nodes = [node('off', 'section')]
    const history = createHistory(doc)
    history.dispatch('p', { type: 'removePage', id: 'q' })
    expect(() => history.dispatch('p', { type: 'removePage', id: 'p' })).toThrow()
    history.undo()
    const cycle = node('loop', 'section')
    cycle.children.push(cycle)
    for (const command of [
      { type: 'addPage', page: { id: 'r', name: '循环', nodes: [cycle] } },
      { type: 'addPage', page: { id: 'a', name: '重复', nodes: [] } },
      { type: 'duplicatePage', id: 'p', name: ' 关于 ' },
      { type: 'renamePage', id: 'p', name: ' 关于 ' },
      { type: 'renamePage', id: 'q', name: ' ' },
      { type: 'removePage', id: 'missing' },
      { type: 'removePage', id: 'q', extra: 1 },
      ...[-1, 1.5, 2].map((index) => ({ type: 'movePage', id: 'p', index })),
      { type: 'variables', variables: [{ key: '_', value: '' }] },
      patch({ toggleTarget: 'off' }),
      patch({ toggleTarget: 'a' }),
      { type: 'insert', node: { ...node('b', 'button'), toggleTarget: 'off' }, to: { parentId: null, index: 0 } },
    ]) {
      expect(() => history.dispatch('p', command as Command)).toThrow()
      expect(history.doc).toBe(doc)
      expect(history.canUndo).toBe(false)
      expect(history.canRedo).toBe(true)
    }
  })

  it('插入、移动、复制超限时保持两个历史栈和快照不变', () => {
    const tree = nested(10)
    const nodes = [tree, node('wrapper', 'section'), ...Array.from({ length: 988 }, (_, i) => node('n' + i))]
    const history = createHistory(design(nodes))
    history.dispatch('p', patch({ text: '修改一' }, 'leaf'))
    const before = history.doc
    history.dispatch('p', patch({ text: '修改二' }, 'leaf'))
    const after = history.doc
    history.undo()
    const cycle = node('cycle', 'section')
    cycle.children.push(cycle)
    const commands: Command[] = [
      { type: 'insert', node: cycle, to: { parentId: 'wrapper', index: 0 } },
      { type: 'insert', node: node('extra'), to: { parentId: 'wrapper', index: 0 } },
      { type: 'duplicate', id: 'leaf' },
      { type: 'duplicatePage', id: 'q', name: '副本' },
      { type: 'addPage', page: { id: 'r', name: '联系', nodes: [node('extra')] } },
      move(tree.id, 0, 'wrapper'),
    ]
    for (const command of commands) {
      expect(() => history.dispatch('p', command)).toThrow()
      expect(history.doc).toBe(before)
      expect(history.canUndo && history.canRedo).toBe(true)
    }
    history.redo()
    expect(history.doc).toBe(after)
  })

  it('重做复制复用快照，避免重新生成标识', () => {
    const history = createHistory(design())
    history.dispatch('p', { type: 'duplicate', id: 'a' })
    const snapshot = history.doc
    history.undo()
    history.redo()
    expect(history.doc).toBe(snapshot)
  })

  it('连续同键合并，撤销和重做分隔输入，分支编辑清除未来', () => {
    const doc = design()
    const history = createHistory(doc)
    history.dispatch('p', patch({ text: '甲' }), 'name')
    history.dispatch('p', patch({ text: '甲乙' }), 'name')
    const end = history.doc
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toBe(end)
    history.dispatch('p', patch({ text: '新' }), 'name')
    history.undo()
    expect(history.doc).toBe(end)
    history.dispatch('p', patch({ text: '分支' }))
    expect(history.canRedo).toBe(false)
    history.redo()
    expect(history.doc.pages[0].nodes[0].text).toBe('分支')
  })

  it('失败与等值操作不修改文档，不清空重做，也不产生空历史', () => {
    const doc = design()
    const history = createHistory(doc)
    history.dispatch('p', patch({ text: '甲' }))
    history.undo()
    history.dispatch('p', patch({ text: 'a', style: {} }))
    history.dispatch('p', move('a', 1))
    expect(() => history.dispatch('p', patch({ style: { radius: 201 } }))).toThrow()
    expect(history.doc).toBe(doc)
    expect(history.canRedo).toBe(true)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc.pages[0].nodes[0].text).toBe('甲')
  })

  it('合并输入回到原值时移除该步，不跨页面合并', () => {
    const history = createHistory(design())
    history.dispatch('p', patch({ text: 'x' }), 'text')
    history.dispatch('p', patch({ text: 'a' }), 'text')
    expect(history.canUndo).toBe(false)
    history.dispatch('p', patch({ text: 'x' }), 'text')
    history.dispatch('q', patch({ text: 'y' }, 'other'), 'text')
    history.undo()
    expect(history.doc.pages[0].nodes[0].text).toBe('x')
    expect(history.canUndo).toBe(true)
  })

  it('最多保留 100 步，空栈撤销无副作用', () => {
    const history = createHistory(design())
    for (let i = 1; i <= 105; i++) history.dispatch('p', patch({ text: String(i) }))
    for (let i = 0; i < 105; i++) history.undo()
    expect(history.doc.pages[0].nodes[0].text).toBe('5')
    expect(history.canUndo).toBe(false)
  })
})
