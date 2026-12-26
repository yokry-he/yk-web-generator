import { describe, expect, it } from 'vitest'
import { applyCommand, cloneManyForPaste, createHistory, makeNode, validateDesign } from './engine'
import type { Command, DesignDoc, DesignNode, InstanceText, NodePatch } from './model'

function box(id: string, ...children: DesignNode[]): DesignNode {
  return { kind: 'section', id, text: id, children, style: {} }
}

function source(...children: DesignNode[]): DesignNode {
  return { ...box('source', ...children), reusable: true }
}

function instance(id = 'instance', sourceId = 'source'): DesignNode {
  return { kind: 'instance', id, sourceId, text: '', children: [], style: {} }
}

function design(nodes: DesignNode[], sources: DesignNode[] = [source()]): DesignDoc {
  return {
    schemaVersion: 2,
    pages: [
      { id: 'p', name: '使用页', nodes },
      { id: 'q', name: '组件页', nodes: sources },
    ],
  }
}

function insert(node: DesignNode, parentId: string | null = null): Command {
  return { type: 'insert', node, to: { parentId, index: 0 } }
}

function patch(id: string, patch: NodePatch): Command {
  return { type: 'patch', id, patch }
}

const detach: Command = { type: 'detach', id: 'instance' }

describe('关联实例与引用完整性', () => {
  it.each([1, 2] as const)('版本 %i 支持跨页实例，校验来源、类型、文案与标识', (schemaVersion) => {
    const item = instance()
    const text = '𠀀'.repeat(500)
    for (const customText of [undefined, '', text])
      validateDesign({ ...design([{ ...item, reusable: false, customText }]), schemaVersion })
    expect(() => makeNode('instance')).toThrow()
    for (const bad of [
      { ...item, children: [box('child')] },
      { ...item, reusable: true },
      { ...item, id: 'source' },
      { ...item, id: 'q' },
      ...[undefined, null, 1, '', ' ', 'missing', 'instance', 'p'].map((sourceId) => ({ ...item, sourceId })),
      ...[text + '字', 1, null].map((customText) => ({ ...item, customText })),
      { ...box('ordinary'), sourceId: 'source' },
      { ...box('ordinary'), customText: '' },
    ])
      expect(() => validateDesign(design([bad as DesignNode]))).toThrow()
    expect(() => validateDesign(design([item], [box('source')]))).toThrow()
    expect(() => validateDesign(design([item, instance('second', item.id)]))).toThrow()
    const history = createHistory(design([item]))
    for (const bad of [{ customText: text + '字' }, { sourceId: 'other' }, { reusable: true }])
      expect(() => history.dispatch('p', patch(item.id, bad as NodePatch))).toThrow()
    history.dispatch('p', patch(item.id, { customText: text }))
    const saved = history.doc
    history.dispatch('p', patch(item.id, { customText: text }))
    expect(history.doc).toBe(saved)
    history.dispatch('p', patch(item.id, { customText: '' }))
    expect(history.doc.pages[0].nodes[0].customText).toBe('')
    history.undo()
    expect(history.doc).toBe(saved)
  })

  it('实例祖先不能是可复用图层，移动、插入和标记祖先均不可绕过', () => {
    const parent = box('parent', box('inner', instance()))
    expect(() => validateDesign(design([{ ...parent, reusable: true }]))).toThrow()
    const doc = design([parent, source(box('slot'))], [])
    const history = createHistory(doc)
    for (const command of [
      patch('parent', { reusable: true }),
      insert(instance('added'), 'slot'),
      { type: 'move', id: 'parent', to: { parentId: 'slot', index: 0 } },
      { type: 'move', id: 'instance', to: { parentId: 'source', index: 0 } },
    ] satisfies Command[]) {
      expect(() => history.dispatch('p', command)).toThrow()
      expect(history.doc).toBe(doc)
    }
  })

  it('仅已引用的源要求容器自足，动作、旧目标和条件都受约束，仍可跨页导航', () => {
    const button = { ...makeNode('button'), id: 'trigger' }
    const external = box('outside')
    const root = source(button, box('inside'))
    const doc = design([instance()], [root, external])
    const history = createHistory(doc)
    const invalid: NodePatch[] = [
      { toggleTarget: 'outside' },
      { steps: [{ action: 'show', target: 'outside' }] },
      { steps: [{ action: 'notice', target: '提示', condition: { sectionId: 'outside', state: 'hidden' } }] },
      { steps: [{ action: 'navigate', target: 'p', condition: { sectionId: 'outside', state: 'visible' } }] },
    ]
    for (const change of invalid) {
      const unused = applyCommand(design([], [root, external]), 'q', patch('trigger', change))
      expect(() => applyCommand(unused, 'p', insert(instance()))).toThrow()
      expect(() => history.dispatch('q', patch('trigger', change))).toThrow()
      expect(history.doc).toBe(doc)
    }
    history.dispatch(
      'q',
      patch('trigger', {
        steps: [
          { action: 'scroll', target: 'inside', condition: { sectionId: 'source', state: 'visible' } },
          { action: 'navigate', target: 'p' },
        ],
      }),
    )
    const move: Command = { type: 'move', id: 'inside', to: { parentId: null, index: 0 } }
    expect(() => history.dispatch('q', move)).toThrow()
    const changed = history.doc
    history.dispatch('q', { type: 'remove', id: 'inside' })
    expect(history.doc.pages[1].nodes[0].children[0].steps).toEqual([{ action: 'navigate', target: 'p' }])
    history.undo()
    expect(history.doc).toBe(changed)
  })

  it('不得删除、解组或取消仍被引用的源，包括祖先与所在页面', () => {
    const doc = design([instance()], [box('wrapper', source(box('child')))])
    const history = createHistory(doc)
    for (const command of [
      patch('source', { reusable: false }),
      patch('source', { reusable: undefined }),
      { type: 'remove', id: 'source' },
      { type: 'remove', id: 'wrapper' },
      { type: 'ungroup', id: 'source' },
      { type: 'removePage', id: 'q' },
    ] satisfies Command[]) {
      expect(() => history.dispatch('q', command)).toThrow(/解除/)
      expect(history.doc).toBe(doc)
      expect(history.canUndo).toBe(false)
    }
    history.dispatch('p', { type: 'batch', commands: [detach, { type: 'removePage', id: 'q' }] })
    expect(history.doc.pages).toHaveLength(1)
    expect(history.doc.pages[0].nodes[0].kind).toBe('section')
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('同批可先放置实例再插入源，但不能先移除源再以相同 ID 顶替', () => {
    const doc = design([], [])
    const history = createHistory(doc)
    history.dispatch('p', { type: 'batch', commands: [insert(instance()), insert(source())] })
    const saved = history.doc
    for (const commands of [
      [{ type: 'remove', id: 'source' }, insert(source(box('replacement')))],
      [patch('source', { reusable: false }), { type: 'remove', id: 'instance' }],
    ] satisfies Command[][]) {
      expect(() => history.dispatch('p', { type: 'batch', commands })).toThrow(/解除/)
      expect(history.doc).toBe(saved)
    }
    history.dispatch('p', { type: 'batch', commands: [detach, patch('source', { reusable: false })] })
    expect(history.doc.pages[0].nodes[0].reusable).toBe(false)
    history.undo()
    expect(history.doc).toBe(saved)
  })

  it('全项目按每次引用累计源根和后代，满额后复制、扩容、移动和组合都检查上限', () => {
    const items = Array.from({ length: 29 }, (_, i) => instance('copy' + i))
    const children = Array.from({ length: 99 }, (_, i) => box('child' + i))
    const doc = design(items, [source(...children), instance(), box('free')])
    const history = createHistory(doc)
    const overflow = design([...items, instance()], [source(...children, box('extra'))])
    expect(() => validateDesign(overflow)).toThrow(/3000/)
    expect(() => history.dispatch('p', { type: 'duplicate', id: 'copy0' })).toThrow(/3000/)
    expect(() => history.dispatch('p', { type: 'duplicatePage', id: 'p', name: '副本' })).toThrow(/3000/)
    for (const command of [
      insert(box('extra'), 'source'),
      { type: 'move', id: 'free', to: { parentId: 'source', index: 0 } },
      { type: 'group', id: 'group', ids: ['child0', 'child1'] },
    ] satisfies Command[]) {
      expect(() => history.dispatch('q', command)).toThrow(/3000/)
      expect(history.doc).toBe(doc)
    }
    history.dispatch('q', detach)
    history.dispatch('q', insert(box('extra'), 'source'))
    validateDesign(history.doc)
  })
})

describe('解除关联', () => {
  it('仅展开选中实例，保留根 ID、继承断点覆盖并重建内层引用，撤销重做复用快照', () => {
    const button = { ...makeNode('button'), toggleTarget: 'source' }
    const form = makeNode('form')
    form.steps = [
      { action: 'hide', target: 'source', condition: { sectionId: 'inner', state: 'visible' } },
      { action: 'scroll', target: 'inner', condition: { sectionId: 'source', state: 'hidden' } },
      { action: 'navigate', target: 'q' },
    ]
    const root = source(button, form, { ...box('inner'), reusable: true })
    root.locked = true
    root.hidden = true
    root.style = { padding: 24, rowGap: 4 }
    root.tablet = { padding: 32, columnGap: 10 }
    root.mobile = { padding: 12, rowGap: 8 }
    const item = instance()
    item.style = { padding: 16 }
    item.mobile = { padding: 0 }
    item.customText = '本地标题'
    const sibling = instance('sibling')
    const doc = design([box('parent', item, sibling)], [root])
    const before = structuredClone(doc)
    const history = createHistory(doc)
    history.dispatch('p', detach)
    const saved = history.doc
    const [copy, untouched] = saved.pages[0].nodes[0].children
    expect(untouched).toBe(sibling)
    expect(saved.pages[1]).toBe(doc.pages[1])
    expect(doc).toEqual(before)
    expect(copy).toMatchObject({
      id: 'instance',
      kind: 'section',
      hidden: false,
      text: '本地标题',
      style: { padding: 16, rowGap: 4 },
    })
    expect(copy.tablet).toEqual({ columnGap: 10 })
    expect(copy.mobile).toEqual({ padding: 0, rowGap: 8 })
    for (const key of ['locked', 'reusable', 'customText', 'sourceId']) expect(copy).not.toHaveProperty(key)
    const [newButton, newForm, inner] = copy.children
    expect(inner.id).not.toBe('inner')
    expect(inner).not.toHaveProperty('reusable')
    expect(newButton.toggleTarget).toBe(copy.id)
    expect(newForm.steps).toEqual([
      { action: 'hide', target: copy.id, condition: { sectionId: inner.id, state: 'visible' } },
      { action: 'scroll', target: inner.id, condition: { sectionId: copy.id, state: 'hidden' } },
      { action: 'navigate', target: 'q' },
    ])
    expect(newForm.steps![0].condition).not.toBe(form.steps[0].condition)
    expect(newForm.form!.fields[0].id).not.toBe(form.form!.fields[0].id)
    expect(inner.style).not.toBe(root.children[2].style)
    validateDesign(saved)
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toBe(saved)
    history.dispatch('p', patch(inner.id, { text: '独立编辑' }))
    expect(root.children[2].text).toBe('inner')
  })

  it('复制实例保持关联，解除叶子实例的空文案跟随源，不添加容器字段', () => {
    const root = { ...makeNode('button'), id: 'source', reusable: true }
    const item = { ...instance(), customText: '' }
    const doc = design([item], [root])
    const duplicate = applyCommand(doc, 'p', { type: 'duplicatePage', id: 'p', name: '另一页' })
    const [pasted] = cloneManyForPaste([item], doc.pages[1], doc.pages)
    for (const copy of [duplicate.pages[1].nodes[0], pasted]) {
      expect(copy.id).not.toBe(item.id)
      expect(copy).toMatchObject({ kind: 'instance', sourceId: root.id, customText: '' })
    }
    const result = applyCommand(doc, 'p', detach).pages[0].nodes[0]
    expect(result).toMatchObject({ id: item.id, kind: 'button', text: root.text })
    expect(result).not.toHaveProperty('hidden')
  })

  it('只能解除当前页的未锁定实例，失败保留原快照和重做', () => {
    const doc = design([instance(), box('free')])
    const history = createHistory(doc)
    history.dispatch('p', detach)
    history.undo()
    for (const command of [
      { type: 'detach', id: 'free' },
      { type: 'detach', id: 'source' },
      { ...detach, extra: true },
      { type: 'batch', commands: [patch('instance', { locked: true }), detach] },
      { type: 'batch', commands: [detach, detach] },
    ]) {
      expect(() => history.dispatch('p', command as Command)).toThrow()
      expect(history.doc).toBe(doc)
      expect(history.canRedo).toBe(true)
    }
    const locked = { ...box('parent', instance()), locked: true }
    expect(() => applyCommand(design([locked]), 'p', detach)).toThrow(/锁/)
  })

  it('按替换后的真实节点数与深度校验，已满时仍可解除叶子实例', () => {
    const others = Array.from({ length: 999 }, (_, i) => box(String(i)))
    const full = design([instance(), ...others])
    validateDesign(applyCommand(full, 'p', detach))
    const root = source(box('child'))
    const over = design([instance(), ...others], [root])
    validateDesign(over)
    expect(() => applyCommand(over, 'p', detach)).toThrow(/1000/)
    let parent = instance()
    for (let i = 0; i < 9; i++) parent = box(String(i), parent)
    expect(() => applyCommand(design([parent], [root]), 'p', detach)).toThrow(/10 层/)
  })
})

describe('实例子层文案', () => {
  const title = { ...makeNode('heading'), id: 'title' }
  const root = source(box('group', title), box('slot'))
  const override = { id: 'title', text: '实例标题' }
  const item = { ...instance(), textOverrides: [override] }
  const reset = patch('instance', { textOverrides: [] })

  it.each([1, 2] as const)('版本 %i 仅允许六种源内后代，最多 32 项，每项按码点计数', (schemaVersion) => {
    const kinds = ['heading', 'text', 'button', 'image', 'form', 'widget'] as const
    const children = Array.from({ length: 33 }, (_, i) => makeNode(kinds[i % kinds.length]))
    const overrides = children.map(({ id }) => ({ id, text: '𠀀'.repeat(500) }))
    const doc = (textOverrides: unknown) => ({
      ...design([{ ...item, textOverrides } as DesignNode], [source(box('wrapper', ...children)), title]),
      schemaVersion,
    })
    validateDesign(doc([]))
    validateDesign(doc(overrides.slice(0, 32)))
    for (const invalid of [
      overrides,
      [overrides[0], { ...overrides[0], text: '重复' }],
      [override],
      [null],
      null,
      {},
      new Array(1),
      [{ ...overrides[0], extra: true }],
      ...['wrapper', 'missing', '', ' ', 2, null].map((id) => [{ ...overrides[0], id }]),
      ...['', ' \t ', overrides[0].text + '字', 1, null].map((text) => [{ ...overrides[0], text }]),
    ])
      expect(() => validateDesign(doc(invalid))).toThrow()
    for (const kind of ['booking', 'divider'] as const) {
      const unsupported = { ...makeNode(kind), id: 'title' }
      expect(() => validateDesign(design([item], [source(unsupported)]))).toThrow()
    }
    const leaf = { ...title, reusable: true }
    expect(() => validateDesign(design([{ ...item, sourceId: title.id }], [leaf]))).toThrow()
    expect(() => validateDesign(design([{ ...title, textOverrides: [] }]))).toThrow()
  })

  it('补丁、插入、复制和粘贴各自独立；解除关联后只保留展开文案和新 ID', () => {
    const history = createHistory(design([], [root]))
    const input = structuredClone(item)
    history.dispatch('p', insert(input))
    input.textOverrides[0].text = '修改外部对象'
    const before = history.doc
    expect(before.pages[0].nodes[0].textOverrides).toEqual([override])
    const textOverrides = [{ id: title.id, text: '改写标题' }]
    history.dispatch('p', patch('instance', { textOverrides }), '文案')
    const saved = history.doc
    history.dispatch('p', patch('instance', { textOverrides: structuredClone(textOverrides) }))
    expect(history.doc).toBe(saved)
    textOverrides[0].text = '再次修改外部对象'
    expect(saved.pages[0].nodes[0].textOverrides![0].text).toBe('改写标题')
    history.dispatch('p', patch('instance', { textOverrides: [override] }), '文案')
    expect(history.doc).toBe(before)
    history.dispatch('p', { type: 'duplicate', id: 'instance' })
    const [original, duplicate] = history.doc.pages[0].nodes
    const [pasted] = cloneManyForPaste([original], history.doc.pages[1], history.doc.pages)
    for (const copy of [duplicate, pasted]) {
      expect(copy.sourceId).toBe('source')
      expect(copy.textOverrides).toEqual([override])
      expect(copy.textOverrides).not.toBe(original.textOverrides)
      expect(copy.textOverrides![0]).not.toBe(original.textOverrides![0])
    }
    history.dispatch('p', detach)
    const independent = history.doc.pages[0].nodes[0]
    expect(independent).not.toHaveProperty('textOverrides')
    expect(independent.children[0].children[0].text).toBe(override.text)
    expect(independent.children[0].children[0].id).not.toBe(override.id)
    expect(history.doc.pages[1].nodes[0]).toBe(root)
    history.undo()
    expect(history.doc.pages[0].nodes[0]).toBe(original)
  })

  it('拒绝跨源补丁与无效的批次展开，允许批量前向引用；失败保留重做', () => {
    const empty = design([], [])
    const history = createHistory(empty)
    history.dispatch('p', { type: 'batch', commands: [insert(item), insert(root)] })
    const saved = history.doc
    history.dispatch('p', reset)
    history.undo()
    const invalid = patch('instance', { textOverrides: [{ ...override, id: 'slot' }] })
    for (const command of [invalid, { type: 'batch', commands: [invalid, detach] }] satisfies Command[]) {
      expect(() => history.dispatch('p', command)).toThrow(/子图层/)
      expect(history.doc).toBe(saved)
      expect(history.canRedo).toBe(true)
    }
    const other = design([instance(), title])
    expect(() => applyCommand(other, 'p', patch('instance', { textOverrides: [override] }))).toThrow()
    const locked = design([{ ...item, locked: true }], [root])
    expect(() => applyCommand(locked, 'p', reset)).toThrow(/锁/)
  })

  it('禁止删除或移出被覆盖的子层及其祖先，同一源内移动、解组及重置后删除可撤销', () => {
    const doc = design([item], [root])
    const history = createHistory(doc)
    for (const id of ['title', 'group']) {
      const remove: Command = { type: 'remove', id }
      const move: Command = { type: 'move', id, to: { parentId: null, index: 0 } }
      for (const command of [remove, move]) {
        expect(() => history.dispatch('q', command)).toThrow(/先重置/)
        expect(history.doc).toBe(doc)
      }
    }
    history.dispatch('q', { type: 'move', id: 'title', to: { parentId: 'slot', index: 0 } })
    expect(history.doc.pages[1].nodes[0].children[1].children[0]).toBe(title)
    history.dispatch('q', { type: 'ungroup', id: 'slot' })
    expect(history.doc.pages[0].nodes[0]).toBe(item)
    history.undo()
    history.undo()
    expect(history.doc).toBe(doc)
    history.dispatch('p', reset)
    history.dispatch('q', { type: 'remove', id: 'group' })
    validateDesign(history.doc)
    history.undo()
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('嵌套源只保护实际离开的范围，同批必须先重置最后一个相关实例', () => {
    const nested = { ...box('nested', title), reusable: true }
    const outer = source(nested, box('slot'))
    const second = { ...instance('second', 'nested'), textOverrides: [override] }
    const doc = design([outer, item, second], [])
    const history = createHistory(doc)
    const move: Command = { type: 'move', id: 'title', to: { parentId: 'slot', index: 0 } }
    const clear = patch('second', { textOverrides: undefined })
    expect(() => history.dispatch('p', { type: 'batch', commands: [move, clear] })).toThrow(/先重置/)
    expect(history.doc).toBe(doc)
    history.dispatch('p', { type: 'batch', commands: [clear, move] })
    expect(history.doc.pages[0].nodes[1]).toBe(item)
    expect(() => history.dispatch('p', { type: 'remove', id: 'title' })).toThrow(/先重置/)
    history.undo()
    expect(history.doc).toBe(doc)
    history.dispatch('p', { type: 'batch', commands: [reset, clear, { type: 'remove', id: 'title' }] })
    expect(history.doc.pages[0].nodes[0].children[0].children).toEqual([])
    history.undo()
    expect(history.doc).toBe(doc)
  })
})

describe('已有变量的引用保护', () => {
  it.each(['普通文案', '实例文案', '子层文案'])('%s 阻止删除或改名，修改值和无引用键不受影响', (kind) => {
    const binding = '{{ brand }} + {{unknown}}'
    const title = { ...makeNode('text'), id: 'title' }
    const item = instance()
    if (kind === '普通文案') title.text = binding
    if (kind === '实例文案') item.customText = binding
    if (kind === '子层文案') item.textOverrides = [{ id: title.id, text: binding }]
    const doc = design([item], [source(title)])
    doc.variables = [
      { key: 'brand', value: '品牌' },
      { key: 'other', value: '其他' },
    ]
    const history = createHistory(doc)
    for (const variables of [[], [{ key: 'Brand', value: '品牌' }]]) {
      expect(() => history.dispatch('q', { type: 'variables', variables })).toThrow(/brand.*引用/)
      expect(history.doc).toBe(doc)
    }
    history.dispatch('q', { type: 'variables', variables: [{ key: 'brand', value: '新品牌' }] })
    expect(history.doc.variables).toEqual([{ key: 'brand', value: '新品牌' }])
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('按批次执行时的引用保护，先消除覆盖再删变量可一次撤销', () => {
    const textOverrides: InstanceText[] = [{ id: 'title', text: '{{brand}}' }]
    const doc = design([{ ...instance(), textOverrides }], [source({ ...makeNode('text'), id: 'title' })])
    doc.variables = [{ key: 'brand', value: '品牌' }]
    const history = createHistory(doc)
    const clear = patch('instance', { textOverrides: [] })
    const remove: Command = { type: 'variables', variables: [] }
    expect(() => history.dispatch('p', { type: 'batch', commands: [remove, clear] })).toThrow(/引用/)
    expect(history.doc).toBe(doc)
    history.dispatch('p', { type: 'batch', commands: [clear, remove] })
    expect(history.doc.variables).toEqual([])
    history.undo()
    expect(history.doc).toBe(doc)
  })
})
