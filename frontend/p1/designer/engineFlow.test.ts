import { describe, expect, it } from 'vitest'
import { applyCommand, cloneManyForPaste, createHistory, makeNode, validateDesign } from './engine'
import type { Command, DesignDoc, DesignNode, FlowStep, NodeStyle } from './model'

function section(id: string, ...children: DesignNode[]): DesignNode {
  return { id, kind: 'section', text: id, style: {}, children }
}

function design(...nodes: DesignNode[]): DesignDoc {
  return {
    schemaVersion: 2,
    pages: [
      { id: 'p', name: '首页', nodes },
      { id: 'q', name: '详情', nodes: [section('other')] },
    ],
  }
}

function flow(kind: 'button' | 'form', ...steps: FlowStep[]): DesignNode {
  return { ...makeNode(kind), id: kind, steps }
}

function when(sectionId: string): FlowStep['condition'] {
  return { sectionId, state: 'hidden' }
}

function insert(node: DesignNode, index: number): Command {
  return { type: 'insert', node, to: { parentId: null, index } }
}

describe('布局扩展', () => {
  const limits = {
    paddingTop: 160,
    paddingRight: 160,
    paddingBottom: 160,
    paddingLeft: 160,
    rowGap: 120,
    columnGap: 120,
    maxWidth: 2560,
    grow: 10,
    zIndex: 99,
  }

  it.each(['style', 'tablet', 'mobile'])('%s 校验闭区间整数、布尔值和对齐枚举', (key) => {
    const doc = (style: unknown) => design({ ...section('box'), [key]: style })
    for (const self of ['auto', 'start', 'center', 'end', 'stretch']) {
      validateDesign(doc({ ...limits, self, wrap: true }))
    }
    for (const name of Object.keys(limits) as (keyof typeof limits)[]) {
      validateDesign(doc({ [name]: 0, wrap: false }))
      for (const value of [-1, 0.5, limits[name] + 1, '1', NaN, Infinity])
        expect(() => validateDesign(doc({ [name]: value }))).toThrow()
    }
    for (const bad of [{ self: 'left' }, { self: null }, { wrap: 1 }, { wrap: 'true' }])
      expect(() => validateDesign(doc(bad))).toThrow()
  })

  it('组合继承各端换行和行列间距，不复制父级尺寸、内边距和层级', () => {
    const host = section('box', section('a'), section('b'))
    const layout: NodeStyle = { wrap: false, rowGap: 0, columnGap: 8 }
    host.style = { ...limits, ...layout, self: 'auto' }
    host.tablet = { wrap: true, rowGap: 30 }
    host.mobile = { columnGap: 0 }
    const history = createHistory(design(host))
    history.dispatch('p', { type: 'group', ids: ['a', 'b'], id: 'group' })
    const group = history.doc.pages[0].nodes[0].children[0]
    expect(group.style).toEqual(layout)
    expect(group.tablet).toEqual(host.tablet)
    expect(group.mobile).toEqual(host.mobile)
    history.dispatch('p', { type: 'patch', id: 'group', patch: { style: { ...layout, grow: 0 } } })
    expect(history.doc.pages[0].nodes[0].children[0].style.grow).toBe(0)
  })
})

describe('动作流程校验与快照', () => {
  it.each([1, 2] as const)('版本 %i 兼容旧链接和空流程，允许前向引用及最多八步', (schemaVersion) => {
    const steps: FlowStep[] = [
      { action: 'show', target: 'box' },
      { action: 'hide', target: 'box', condition: when('box') },
      { action: 'toggle', target: 'box' },
      { action: 'scroll', target: 'box', condition: { sectionId: 'box', state: 'visible' } },
      { action: 'notice', target: '𠀀'.repeat(120) },
      { action: 'navigate', target: 'q', condition: when('box') },
      { action: 'navigate', target: 'p' },
      { action: 'notice', target: '末尾仍需校验' },
    ]
    const legacy = { ...makeNode('button'), href: '#q', toggleTarget: 'box', steps: [] }
    const button = { ...flow('button', ...steps), toggleTarget: '' }
    validateDesign({ ...design(button, flow('form', ...steps), legacy, section('box')), schemaVersion })
    expect(() => validateDesign(design(flow('form', ...steps, steps[0]), section('box')))).toThrow()
  })

  it('严格检查节点类型、旧字段冲突、动作、条件、码点和目标所属范围', () => {
    const notice: FlowStep = { action: 'notice', target: '消息' }
    const trigger = flow('button', notice)
    const badConditions = [
      null,
      when('other'),
      when('button'),
      when(''),
      { ...when('box'), extra: true },
      { sectionId: 'box', state: 'seen' },
    ]
    const badSteps = [
      { ...notice, extra: true },
      { action: 'open', target: 'box' },
      ...['', '   ', '𠀀'.repeat(121), 1].map((target) => ({ ...notice, target })),
      ...['box', 'missing', '#q', ''].map((target) => ({ action: 'navigate', target })),
      ...['button', 'q', 'other', 'missing', ''].map((target) => ({ action: 'scroll', target })),
      ...badConditions.map((condition) => ({ ...notice, condition })),
    ]
    for (const node of [
      { ...section('a'), steps: [] },
      { ...makeNode('text'), steps: [notice] },
      { ...trigger, href: '#q' },
      { ...trigger, toggleTarget: 'box' },
      ...[null, {}, [null], new Array(1)].map((steps) => ({ ...trigger, steps })),
      ...badSteps.map((step) => ({ ...trigger, steps: [step] })),
    ])
      expect(() => validateDesign(design(node as DesignNode, section('box')))).toThrow()
  })

  it('补丁、插入和复制深拷贝动作与条件，等值及合并回原值不入栈', () => {
    const trigger = flow('form', { action: 'scroll', target: 'box', condition: when('box') })
    const history = createHistory(design(section('box')))
    history.dispatch('p', insert(trigger, 0))
    const saved = history.doc
    const initial = saved.pages[0].nodes[0].steps!
    expect(initial[0].condition).not.toBe(trigger.steps![0].condition)
    const steps = structuredClone(trigger.steps!)
    const change: Command = { type: 'patch', id: 'form', patch: { steps } }
    history.dispatch('p', change)
    expect(history.doc).toBe(saved)
    steps[0].condition!.state = 'visible'
    history.dispatch('p', change, '条件')
    steps[0].condition!.state = 'hidden'
    expect(history.doc.pages[0].nodes[0].steps![0].condition!.state).toBe('visible')
    history.dispatch('p', change, '条件')
    expect(history.doc).toBe(saved)
    history.dispatch('p', { type: 'duplicate', id: 'form' })
    const copied = history.doc.pages[0].nodes[1].steps!
    expect(copied).toEqual(initial)
    expect(copied[0]).not.toBe(initial[0])
    expect(copied[0].condition).not.toBe(initial[0].condition)
  })

  it('批次允许后补区块和页面，失败保留原快照与重做', () => {
    const doc = design(flow('form'))
    const history = createHistory(doc)
    const patch: Command = {
      type: 'patch',
      id: 'form',
      patch: { steps: [{ action: 'navigate', target: 'later', condition: when('box') }] },
    }
    const box = insert(section('box'), 1)
    const page: Command = { type: 'addPage', page: { id: 'later', name: '新增页', nodes: [] } }
    history.dispatch('p', { type: 'batch', commands: [patch, box, page] })
    const saved = history.doc
    history.undo()
    const invalid: Command[] = [
      patch,
      insert(flow('button', { action: 'toggle', target: 'other' }), 0),
      { type: 'batch', commands: [patch, box] },
      { type: 'batch', commands: [patch, page] },
    ]
    for (const command of invalid) {
      expect(() => history.dispatch('p', command)).toThrow()
      expect(history.doc).toBe(doc)
      expect(history.canRedo).toBe(true)
    }
    history.redo()
    expect(history.doc).toBe(saved)
  })
})

describe('动作引用的复制和清理', () => {
  const trigger = flow(
    'button',
    { action: 'show', target: 'inner', condition: when('outer') },
    { action: 'navigate', target: 'p', condition: when('inner') },
    { action: 'scroll', target: 'outer' },
    { action: 'notice', target: 'outer' },
  )
  const form = flow(
    'form',
    { action: 'notice', target: '消息', condition: when('outer') },
    { action: 'hide', target: 'inner' },
    { action: 'navigate', target: 'q' },
  )
  const outer = section('outer', form, section('inner'))

  it('复制整页重映射自导航和跨根引用，复制子树只变更内部容器', () => {
    const doc = design(trigger, outer)
    const copy = applyCommand(doc, 'p', { type: 'duplicatePage', id: 'p', name: '新页' }).pages[1]
    const [button, box] = copy.nodes
    const [newForm, inner] = box.children
    expect(button.steps).toEqual([
      { action: 'show', target: inner.id, condition: when(box.id) },
      { action: 'navigate', target: copy.id, condition: when(inner.id) },
      { action: 'scroll', target: box.id },
      { action: 'notice', target: 'outer' },
    ])
    expect(newForm.steps![2].target).toBe('q')
    const duplicate = applyCommand(doc, 'p', { type: 'duplicate', id: 'outer' }).pages[0].nodes[2]
    expect(duplicate.children[0].steps).toEqual([
      { action: 'notice', target: '消息', condition: when(duplicate.id) },
      { action: 'hide', target: duplicate.children[1].id },
      { action: 'navigate', target: 'q' },
    ])
    expect(form.steps![0].condition).toEqual(when('outer'))
  })

  it('跨页粘贴共享映射，只过滤失效页、外部动作及条件缺失的整步', () => {
    const doc = design(trigger, outer)
    const target = doc.pages[1]
    const [button, inner] = cloneManyForPaste([trigger, outer.children[1]], target, doc.pages)
    expect(button.steps).toEqual([
      { action: 'navigate', target: 'p', condition: when(inner.id) },
      { action: 'notice', target: 'outer' },
    ])
    const [stale] = cloneManyForPaste([trigger, outer.children[1]], target, [target])
    expect(stale.steps).toEqual([{ action: 'notice', target: 'outer' }])
    const [same] = cloneManyForPaste([trigger], doc.pages[0], doc.pages)
    expect(same.steps).toEqual(trigger.steps)
    const next = applyCommand(doc, 'q', { type: 'batch', commands: [insert(button, 0), insert(inner, 1)] })
    validateDesign(next)
  })

  it('解组只清理外壳，删容器清理整棵子树，删页仅移除相应导航，可独立撤销', () => {
    const doc = design(trigger, outer)
    const history = createHistory(doc)
    history.dispatch('p', { type: 'ungroup', id: 'outer' })
    const [button, newForm] = history.doc.pages[0].nodes
    expect(button.steps).toEqual([trigger.steps![1], trigger.steps![3]])
    expect(newForm.steps).toEqual(form.steps!.slice(1))
    history.undo()
    expect(history.doc).toBe(doc)
    history.dispatch('p', { type: 'remove', id: 'outer' })
    expect(history.doc.pages[0].nodes[0].steps).toEqual([trigger.steps![3]])
    history.undo()
    history.dispatch('p', { type: 'removePage', id: 'q' })
    const [unchanged, box] = history.doc.pages[0].nodes
    expect(unchanged).toBe(trigger)
    expect(box.children[0].steps).toEqual(form.steps!.slice(0, 2))
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('间接清理也遵守表单和祖先锁，失败不能留下部分改动', () => {
    const locked = { ...section('locked', form), locked: true }
    const doc = design(trigger, section('outer', section('inner')), locked)
    const history = createHistory(doc)
    for (const command of [
      { type: 'removePage', id: 'q' },
      { type: 'remove', id: 'inner' },
      { type: 'ungroup', id: 'outer' },
    ] as const) {
      expect(() => history.dispatch('p', command)).toThrow(/锁/)
      expect(history.doc).toBe(doc)
      expect(history.canUndo).toBe(false)
    }
  })
})
