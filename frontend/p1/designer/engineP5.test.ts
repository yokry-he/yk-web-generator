import { describe, expect, it } from 'vitest'
import { applyCommand, cloneForPaste, cloneManyForPaste, createHistory, makeNode, validateDesign } from './engine'
import type { Command, DesignDoc, DesignNode, MediaItem, NodePatch, NodeStyle, WidgetConfig } from './model'

function layer(id: string, ...children: DesignNode[]): DesignNode {
  return { id, kind: 'section', text: id, children, style: {} }
}

function design(...nodes: DesignNode[]): DesignDoc {
  return {
    schemaVersion: 2,
    pages: [
      { id: 'p', name: '首页', nodes },
      { id: 'q', name: '详情', nodes: [] },
    ],
  }
}

function patch(id: string, patch: NodePatch): Command {
  return { type: 'patch', id, patch }
}

function insert(node: DesignNode, index = 0, parentId: string | null = null): Command {
  return { type: 'insert', node, to: { parentId, index } }
}

function batch(...commands: Command[]): Command {
  return { type: 'batch', commands }
}

function group(...ids: string[]): Command {
  return { type: 'group', id: 'group', ids }
}

function button(toggleTarget: string): DesignNode {
  return { ...makeNode('button'), toggleTarget, href: '#q' }
}

function deepTree(): DesignNode {
  let root = layer('leaf')
  for (let level = 1; level < 10; level++) root = layer('深度' + level, root)
  return root
}

function upload(): MediaItem {
  return {
    id: 'upload-' + crypto.randomUUID(),
    name: '封面',
    src: 'data:image/webp;base64,AQID',
    favorite: false,
  }
}

describe('设计器图层与响应式样式', () => {
  it.each([1, 2] as const)('版本 %i 支持独立的平板和手机覆盖、渐变重置和 Unicode 图层名', (schemaVersion) => {
    const style: NodeStyle = {
      position: 'absolute',
      x: 0,
      y: 3200,
      opacity: 100,
      lineHeight: 1,
      fontFamily: 'sans',
      gradientEnd: '#aBcDEF',
      gradientAngle: 360,
      blur: 0,
      hover: 'lift',
    }
    const tablet: NodeStyle = {
      position: 'flow',
      x: 0.1,
      y: 0.2,
      opacity: 1.5,
      lineHeight: 1.25,
      fontFamily: 'serif',
      gradientEnd: '',
      gradientAngle: 359.5,
      blur: 31.5,
      hover: 'grow',
    }
    const mobile: NodeStyle = {
      x: 100,
      y: 0,
      opacity: 0,
      lineHeight: 3,
      fontFamily: 'mono',
      gradientAngle: 0,
      blur: 32,
      hover: 'dim',
    }
    const doc = { ...design({ ...layer('a'), style, mobile, name: '' }), schemaVersion }
    const history = createHistory(doc)
    const name = '𠀀'.repeat(60)
    history.dispatch('p', patch('a', { tablet, name }), '样式')
    const saved = history.doc
    tablet.blur = 1
    const node = saved.pages[0].nodes[0]
    expect(node).toMatchObject({ name, tablet: { blur: 31.5, gradientEnd: '' } })
    expect(node.style).toBe(style)
    expect(node.mobile).toBe(mobile)
    history.dispatch('p', patch('a', { tablet: { ...node.tablet } }))
    expect(history.doc).toBe(saved)
    history.dispatch('p', patch('a', { tablet: undefined, name: '' }), '样式')
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
  })

  it('三个端拒绝越界、非有限数、非法枚举以及未声明的属性', () => {
    for (const field of ['style', 'tablet', 'mobile']) {
      for (const invalid of [
        { x: -0.1 },
        { x: 100.1 },
        { y: -1 },
        { y: 3200.1 },
        { opacity: -1 },
        { opacity: 101 },
        { lineHeight: 0.9 },
        { lineHeight: 3.1 },
        { blur: -1 },
        { blur: 33 },
        { gradientAngle: -1 },
        { gradientAngle: 361 },
        { gradientEnd: '#fff' },
        { position: 'fixed' },
        { fontFamily: 'custom' },
        { hover: 'scale' },
        { opacity: '0' },
        { y: NaN },
        { x: Infinity },
        { script: true },
        null,
      ])
        expect(() => validateDesign(design({ ...layer('a'), [field]: invalid }))).toThrow()
    }
    for (const bad of [{ name: 1 }, { name: '𠀀'.repeat(61) }, { locked: null }, { locked: 1 }])
      expect(() => applyCommand(design(layer('a')), 'p', patch('a', bad as NodePatch))).toThrow()
  })
})

describe('互动组件', () => {
  it('仅组件携带配置，默认选项卡各自独立，图表限 1 至 7 位 ASCII 数字', () => {
    const node = makeNode('widget')
    expect(node.widget?.kind).toBe('tabs')
    expect(node.widget!.items[0]).not.toBe(makeNode('widget').widget!.items[0])
    validateDesign(design(node))
    const item = { label: '𠀀'.repeat(60), value: '𠀀'.repeat(500), asset: 'forest' }
    const items = Array.from({ length: 12 }, () => item)
    for (const kind of ['tabs', 'accordion', 'carousel', 'table'] as const)
      validateDesign(design({ ...node, widget: { kind, items } }))
    const chart = {
      kind: 'chart' as const,
      items: [
        { ...item, value: '0000001' },
        { label: '乙', value: '0' },
      ],
    }
    validateDesign(design({ ...node, widget: chart }))
    expect(() => validateDesign(design({ ...layer('a'), widget: chart }))).toThrow()
    for (const bad of [
      undefined,
      null,
      { ...chart, kind: 'html' },
      { ...chart, extra: true },
      ...[null, [], [...items, item], [null]].map((items) => ({ kind: 'tabs', items })),
      ...['', '1.2', '-1', ' 1', '1e3', '１２', '12345678', 1].map((value) => ({
        kind: 'chart',
        items: [{ label: '甲', value }],
      })),
      ...[
        { label: ' ' },
        { label: item.label + '字' },
        { value: item.value + '字' },
        { value: 0 },
        { asset: 'https://a.test' },
        { asset: 'constructor' },
        { extra: true },
      ].map((bad) => ({
        kind: 'tabs',
        items: [{ ...item, ...bad }],
      })),
    ])
      expect(() => validateDesign(design({ ...node, widget: bad as WidgetConfig }))).toThrow()
  })

  it('插入、补丁和复制均隔离配置，等值不入栈', () => {
    const node = { ...makeNode('widget'), tablet: { x: 1 } }
    const history = createHistory(design())
    history.dispatch('p', { type: 'insert', node, to: { parentId: null, index: 0 } })
    const original = history.doc
    node.tablet.x = 20
    node.widget!.items[0].label = '新项目'
    expect(original.pages[0].nodes[0].tablet?.x).toBe(1)
    expect(original.pages[0].nodes[0].widget!.items[0].label).not.toBe('新项目')
    const widget: WidgetConfig = { kind: 'accordion', items: [{ label: '问题', value: '' }] }
    history.dispatch('p', patch(node.id, { widget }))
    const saved = history.doc
    history.dispatch('p', patch(node.id, { widget: structuredClone(widget) }))
    expect(history.doc).toBe(saved)
    widget.items[0].label = '更改'
    history.dispatch('p', { type: 'duplicate', id: node.id })
    const [first, second] = history.doc.pages[0].nodes
    expect(first.widget!.items[0].label).toBe('问题')
    expect(second.widget!.items[0]).not.toBe(first.widget!.items[0])
    expect(second.tablet).not.toBe(first.tablet)
  })
})

describe('项目上传素材', () => {
  it('与 Go 严格 Base64 解码一致：拒绝补位前未使用的低位不为零的输入', () => {
    const item = upload()
    const media = (payload: string) => [{ ...item, src: 'data:image/webp;base64,' + payload }]
    for (const payload of ['+/8=', 'YWJj', 'YQ==', 'AQ==']) validateDesign({ ...design(), media: media(payload) })
    for (const payload of ['AR==', 'YWJ=', 'AQ', '-_8=', 'AQ== ', 'A\rQ==']) {
      const command: Command = { type: 'media', media: media(payload) }
      expect(() => validateDesign({ ...design(), media: command.media })).toThrow()
      expect(() => applyCommand(design(), 'p', command)).toThrow()
      expect(() => applyCommand(design(), 'p', batch(command))).toThrow()
    }
  })

  it('严格校验唯一 ID、名称、收藏、条数和 WebP 数据地址（含前缀的总长度）', () => {
    const item = { ...upload(), name: '𠀀'.repeat(80) }
    const full = Array.from({ length: 24 }, upload)
    validateDesign({ ...design(), media: full })
    const prefix = 'data:image/webp;base64,'
    const large = { ...item, src: prefix + 'A'.repeat(699908) }
    const padded = ['YQ==', 'YWI=', 'ab+/'].map((data) => ({ ...upload(), src: prefix + data }))
    const exact = [{ ...large, src: large.src.slice(0, -12) }, ...padded]
    expect(exact.reduce((n, entry) => n + entry.src.length, 0)).toBe(700000)
    validateDesign({ ...design(), media: exact })
    for (const media of [
      null,
      {},
      [null],
      [item, { ...item }],
      [...full, item],
      [large, ...padded],
      ...[
        { id: 'upload-not-uuid' },
        { id: item.id.toUpperCase() },
        { name: ' ' },
        { name: item.name + '字' },
        { favorite: 1 },
        { favorite: undefined },
        { extra: 0 },
        { src: 'https://example.com/1.webp' },
        { src: 'data:image/png;base64,AQID' },
        ...['', 'A', 'ab_', 'AA=A', 'AA==AA==', 'AAAA\n', 'A===', 'AAA-', 'A B='].map((data) => ({
          src: prefix + data,
        })),
      ].map((bad) => [{ ...item, ...bad }]),
    ])
      expect(() => validateDesign({ ...design(), media })).toThrow()
  })

  it('图片、三端背景和组件项在文档、插入、补丁及素材替换时均检查上传引用', () => {
    const item = upload()
    const asset = item.id
    const cases: [DesignNode, NodePatch][] = [
      [makeNode('image'), { asset }],
      [layer('a'), { style: { backgroundImage: asset } }],
      [layer('a'), { tablet: { backgroundImage: asset } }],
      [layer('a'), { mobile: { backgroundImage: asset } }],
      [makeNode('widget'), { widget: { kind: 'carousel', items: [{ label: '甲', value: '', asset }] } }],
    ]
    for (const [node, fields] of cases) {
      const linked = { ...node, ...fields }
      const doc = design(linked)
      expect(() => validateDesign(doc)).toThrow()
      expect(() => applyCommand(design(node), 'p', patch(node.id, fields))).toThrow()
      const insert: Command = { type: 'insert', node: linked, to: { parentId: null, index: 0 } }
      expect(() => applyCommand(design(), 'p', insert)).toThrow()
      const uploaded = applyCommand(design(), 'p', { type: 'media', media: [item] })
      const next = applyCommand(uploaded, 'p', insert)
      validateDesign(next)
      expect(() => applyCommand(next, 'q', { type: 'media', media: [] })).toThrow()
    }
    expect(() => validateDesign(design({ ...makeNode('image'), asset: 'upload-malformed' }))).toThrow()
  })

  it('替换与收藏使用独立快照；撤销和重做复用原始快照', () => {
    const item = upload()
    const history = createHistory(design())
    history.dispatch('p', { type: 'media', media: [item] })
    const uploaded = history.doc
    history.dispatch('p', { type: 'media', media: [{ ...item }] })
    expect(history.doc).toBe(uploaded)
    item.favorite = true
    history.dispatch('p', { type: 'media', media: [item] })
    const saved = history.doc
    expect(saved.media![0].favorite).toBe(true)
    history.undo()
    expect(history.doc).toBe(uploaded)
    expect(uploaded.media![0].favorite).toBe(false)
    history.redo()
    expect(history.doc).toBe(saved)
  })
})

describe('组合与锁定', () => {
  it('组合继承三端排列和间距，不重复应用父层背景和位置', () => {
    const parent = layer('host', layer('a'), layer('b'))
    parent.style = { direction: 'row', align: 'center', gap: 24, padding: 16, background: '#000000' }
    parent.tablet = { columns: 3, gap: 16 }
    parent.mobile = { direction: 'column', gap: 8, position: 'absolute' }
    const result = applyCommand(design(parent), 'p', group('a', 'b')).pages[0].nodes[0].children[0]
    expect(result.style).toEqual({ direction: 'row', align: 'center', gap: 24 })
    expect(result.tablet).toEqual({ columns: 2, gap: 16 })
    expect(result.mobile).toEqual({ direction: 'column', gap: 8 })
  })
  it('同父图层按原顺序放在第一项的位置，解组只解除指向外壳的引用', () => {
    const a = layer('a', button('c'))
    const b = layer('b')
    const c = layer('c')
    const left = layer('left')
    const right = layer('right')
    const doc = design(layer('parent', left, a, b, c, right), layer('sibling'))
    const history = createHistory(doc)
    history.dispatch('p', group('c', 'a'))
    const grouped = history.doc
    const [parent, sibling] = grouped.pages[0].nodes
    expect(sibling).toBe(doc.pages[0].nodes[1])
    expect(parent.children.map((n) => n.id)).toEqual(['left', 'group', 'b', 'right'])
    expect(parent.children[1]).toMatchObject({ kind: 'section', children: [a, c] })
    expect(parent.children[1].children[0]).toBe(a)
    history.dispatch('p', insert(button('group'), 0, 'group'))
    history.dispatch('p', insert(button('group')))
    const linked = history.doc
    history.dispatch('p', { type: 'ungroup', id: 'group' })
    const [outside, result] = history.doc.pages[0].nodes
    expect(outside).toMatchObject({ toggleTarget: '', href: '#q' })
    expect(result.children[1].toggleTarget).toBe('')
    expect(result.children.slice(2)).toEqual([a, c, b, right])
    expect(result.children[2].children[0].toggleTarget).toBe('c')
    validateDesign(history.doc)
    history.undo()
    expect(history.doc).toBe(linked)
    history.redo()
    expect(doc.pages[0].nodes[0].children).toEqual([left, a, b, c, right])
    const roots = design(a, c)
    const next = applyCommand(roots, 'p', group('a', 'c'))
    expect(applyCommand(next, 'p', { type: 'ungroup', id: 'group' })).toEqual(roots)
  })

  it('拒绝无效选区、跨父级/页面、重复标识、空容器和超限组合', () => {
    const text = makeNode('text')
    const doc = design(layer('a', layer('child')), layer('b'), text)
    doc.pages[1].nodes.push(layer('other'))
    for (const command of [
      group(),
      group('a'),
      group('a', 'a'),
      group('a', 'unknown'),
      group('a', 'child'),
      group('child', 'b'),
      group('a', 'other'),
      { ...group('a', 'b'), id: 'other' },
      { ...group('a', 'b'), id: ' ' },
      { ...group('a', 'b'), ids: 'ab' },
      { type: 'ungroup', id: text.id },
      { type: 'ungroup', id: 'b' },
    ])
      expect(() => applyCommand(doc, 'p', command as Command)).toThrow()
    const deep = deepTree()
    expect(() => applyCommand(design(deep, layer('b')), 'p', group(deep.id, 'b'))).toThrow()
    const full = design(...Array.from({ length: 1000 }, (_, i) => layer(String(i))))
    expect(() => applyCommand(full, 'p', group('0', '1'))).toThrow()
  })

  it('仅可单独解开本层锁或复制，不得编辑锁定分支或向其中放入图层', () => {
    const child = { ...layer('child'), locked: true }
    const root = { ...layer('root', layer('inner', child, layer('peer'))), locked: true }
    const doc = design(root, layer('free'))
    const history = createHistory(doc)
    const hiddenUnlock = Object.defineProperty({ text: '伪造补丁' }, 'locked', { value: false })
    expect(() => history.dispatch('p', patch('root', hiddenUnlock))).toThrow()
    for (const command of [
      patch('root', { text: '更改' }),
      patch('root', { locked: false, name: '顺带修改' }),
      patch('root', { locked: undefined }),
      patch('child', { locked: false }),
      patch('inner', { locked: false }),
      patch('peer', { reusable: true }),
      { type: 'remove', id: 'child' },
      { type: 'remove', id: 'root' },
      { type: 'ungroup', id: 'inner' },
      { type: 'ungroup', id: 'root' },
      group('free', 'root'),
      group('peer', 'child'),
      insert(layer('new'), 0, 'root'),
      insert(layer('new'), 0, 'inner'),
      { type: 'duplicate', id: 'peer' },
      { type: 'move', id: 'free', to: { parentId: 'inner', index: 0 } },
      { type: 'move', id: 'inner', to: { parentId: null, index: 0 } },
      { type: 'move', id: 'root', to: { parentId: null, index: 2 } },
      batch(patch('free', { locked: true }), insert(layer('new'), 0, 'free')),
    ]) {
      expect(() => history.dispatch('p', command as Command)).toThrow(/锁/)
      expect(history.doc).toBe(doc)
    }
    expect(cloneForPaste(child, doc.pages[1]).id).not.toBe(child.id)
    const result = applyCommand(doc, 'p', { type: 'duplicate', id: root.id })
    expect(result.pages[0].nodes).toHaveLength(3)
    history.dispatch('p', patch('root', { locked: false }))
    expect(() => history.dispatch('p', { type: 'remove', id: 'root' })).toThrow(/锁/)
    history.dispatch('p', patch('child', { locked: false }))
    history.dispatch('p', patch('child', { name: '更改' }))
    expect(history.doc.pages[0].nodes[0].children[0].children[0].name).toBe('更改')
  })

  it('删除区块、解组和删除页面不能隐式修改锁定按钮或删除锁定后代', () => {
    const container = layer('box', layer('inside'))
    const locked = { ...layer('locked', button('box')), locked: true }
    const doc = design(container, locked)
    for (const command of [
      { type: 'remove', id: 'box' },
      { type: 'ungroup', id: 'box' },
      { type: 'removePage', id: 'p' },
      { type: 'removePage', id: 'q' },
    ] as const)
      expect(() => applyCommand(doc, 'p', command)).toThrow(/锁/)
    expect(locked.children[0]).toMatchObject({ toggleTarget: 'box', href: '#q' })
  })
})

describe('复制与原子批处理', () => {
  it('复制后删除了目标页，粘贴时只清理失效页内链接', () => {
    const host = design(layer('box')).pages[0]
    const buttons = ['#gone', '#' + host.id, 'https://example.com'].map((href) => ({
      ...makeNode('button'),
      href,
    }))
    const [copy] = cloneManyForPaste([layer('group', ...buttons)], host, [host])
    expect(copy.children.map((item) => item.href)).toEqual([undefined, '#' + host.id, 'https://example.com'])
    expect(buttons[0].href).toBe('#gone')
  })
  it('可复用标志可独立修改；副本、页面副本和跨页粘贴逐层移除标志', () => {
    const child = { ...makeNode('form'), reusable: true }
    const root = layer('root', child)
    const doc = design(root)
    const marked = applyCommand(doc, 'p', patch('root', { reusable: true }))
    const source = marked.pages[0].nodes[0]
    expect(source.reusable).toBe(true)
    expect(root.reusable).toBeUndefined()
    expect(applyCommand(marked, 'p', patch('root', { reusable: true }))).toBe(marked)
    expect(() => validateDesign(design({ ...root, reusable: 0 } as unknown as DesignNode))).toThrow()
    expect(() => applyCommand(doc, 'p', patch('root', { reusable: 'yes' } as unknown as NodePatch))).toThrow()
    const duplicate = applyCommand(marked, 'p', { type: 'duplicate', id: root.id })
    const pageCopy = applyCommand(marked, 'p', { type: 'duplicatePage', id: 'p', name: '副本' })
    for (const copy of [
      duplicate.pages[0].nodes[1],
      pageCopy.pages[1].nodes[0],
      cloneForPaste(source, doc.pages[1]),
    ]) {
      expect(copy).not.toHaveProperty('reusable')
      expect(copy.children[0]).not.toHaveProperty('reusable')
      expect(copy.id).not.toBe(root.id)
      expect(copy.children[0].id).not.toBe(child.id)
      expect(copy.children[0].form!.fields[0].id).not.toBe(child.form!.fields[0].id)
    }
    expect(source.reusable && child.reusable).toBe(true)
  })

  it('跨根前向引用随副本更新，保留目标页存在的容器，清除缺失或类型错误的目标', () => {
    const text = makeNode('text')
    const doc = design(layer('outside'), text)
    const inputs = [button('inside'), layer('inside', button('outside'), button('absent'), button(text.id))]
    const wrapped = cloneForPaste(layer('temp', ...inputs), doc.pages[0])
    expect(wrapped.children[0].toggleTarget).toBe(wrapped.children[1].id)
    const [first, second] = cloneManyForPaste(inputs, doc.pages[0])
    expect(first.toggleTarget).toBe(second.id)
    expect(second.id).not.toBe('inside')
    expect(second.children.map((n) => n.toggleTarget)).toEqual(['outside', '', ''])
    expect(second.children[1].href).toBe('#q')
    expect(inputs[0].toggleTarget).toBe('inside')
    const history = createHistory(doc)
    history.dispatch('p', batch(insert(first), insert(second, 1)))
    const result = history.doc
    expect(result.pages[0].nodes.slice(0, 2)).toEqual([first, second])
    validateDesign(result)
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toBe(result)
  })

  it('多选复制不占用第十层或额外的节点名额；循环、超限和重复 ID 在递归复制前拒绝', () => {
    const [page] = design().pages
    const source = [deepTree(), ...Array.from({ length: 990 }, (_, i) => layer(String(i)))]
    expect(cloneManyForPaste(source, page)).toHaveLength(991)
    const cycle = layer('cycle')
    cycle.children.push(cycle)
    expect(() => cloneForPaste(cycle, page)).toThrow()
    expect(() => cloneForPaste(layer('ok'), { ...page, nodes: [cycle] })).toThrow()
    expect(() => cloneManyForPaste([...source, layer('extra')], page)).toThrow()
    expect(() => cloneManyForPaste([source[0], source[0]], page)).toThrow()
  })

  it('批量命令顺序应用，允许后续补齐素材或容器，最终缺失、跨页或类型错误则保留重做', () => {
    const trigger = button('')
    const item = upload()
    const doc = design(trigger)
    doc.pages[1].nodes.push(layer('other'))
    const history = createHistory(doc)
    history.dispatch(
      'p',
      batch(
        patch(trigger.id, { toggleTarget: 'later' }),
        batch(insert({ ...makeNode('image'), asset: item.id }), insert(layer('later'), 1)),
        { type: 'media', media: [item] },
      ),
    )
    const saved = history.doc
    validateDesign(saved)
    history.undo()
    const text = makeNode('text')
    for (const invalid of [
      batch(insert(button('absent')), insert(layer('unrelated'))),
      batch(insert(button('other'))),
      batch(insert(button(text.id)), insert(text, 1)),
      batch(insert({ ...makeNode('image'), asset: item.id })),
      batch(insert(layer('duplicate')), insert(layer('duplicate'))),
      batch(insert(layer('new')), patch('new', { style: { y: -1 } })),
    ]) {
      expect(() => history.dispatch('p', invalid)).toThrow()
      expect(history.doc).toBe(doc)
      expect(history.canUndo).toBe(false)
      expect(history.canRedo).toBe(true)
    }
    history.dispatch('p', batch(insert(layer('same')), { type: 'remove', id: 'same' }))
    expect(history.doc).toBe(doc)
    history.redo()
    expect(history.doc).toBe(saved)
  })

  it('循环、畸形或过深的批量输入不能污染快照', () => {
    const history = createHistory(design())
    const cycle: Command = { type: 'batch', commands: [] }
    cycle.commands.push(cycle)
    expect(() => history.dispatch('p', cycle)).toThrow(/循环/)
    let deep = batch(insert(layer('a')))
    for (let i = 0; i < 100; i++) deep = batch(deep)
    for (const invalid of [
      deep,
      { type: 'batch', commands: {} },
      { ...batch(), extra: 1 },
      { type: 'batch', commands: [null] },
      { type: 'batch', commands: new Array(1) },
      { type: 'batch', commands: Array(1001).fill(batch()) },
    ]) {
      expect(() => history.dispatch('p', invalid as Command)).toThrow()
      expect(history.canUndo).toBe(false)
    }
  })
})
