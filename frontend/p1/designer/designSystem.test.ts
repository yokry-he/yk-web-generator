import { describe, expect, it } from 'vitest'
import { applyCommand, createHistory, makeNode, validateDesign } from './engine'
import { makeInstance, resolveInstance } from './instances'
import { bindingCounts } from './bindings'
import { projectStyles } from './designSystem'
import type { Command, ComponentProp, DesignDoc, DesignNode, NodePatch, StyleToken } from './model'

const brand: StyleToken = { id: 'brand', name: '品牌', kind: 'color', value: '#123456' }
const inset: StyleToken = { id: 'pad', name: '间距', kind: 'spacing', value: 0 }
const linked: DesignNode = {
  ...makeNode('heading'),
  tokenRefs: [{ field: 'color', tokenId: brand.id }],
  style: { color: '#000000' },
  mobile: { color: '#222222' },
}
function doc(...nodes: DesignNode[]): DesignDoc {
  return {
    schemaVersion: 2,
    pages: [{ id: 'p', name: '首页', nodes }],
    styleTokens: [brand, inset],
  }
}
function patch(node: DesignNode, changes: NodePatch): Command {
  return { type: 'patch', id: node.id, patch: changes }
}
function component(...children: DesignNode[]): DesignNode {
  return { ...makeNode('section'), reusable: true, allowNested: true, children }
}

describe('项目令牌', () => {
  it('按类型、取值、数量、标识、名称及字段白名单校验，拒绝缺失、重复和非法引用', () => {
    validateDesign(doc(linked))
    for (const styleTokens of [
      null, [null], [brand, brand], [brand, { ...inset, name: ' 品牌 ' }],
      [{ ...brand, id: '__bad id' }], [{ ...inset, value: -1 }], [{ ...inset, value: true }],
      [{ ...inset, kind: 'fontSize', value: 129 }], [{ ...inset, kind: 'radius', value: 201 }],
      [{ ...brand, value: 'var(--a)' }], [{ ...brand, value: 'url(x)' }], [{ ...brand, scope: 'other' }],
      Array.from({ length: 65 }, (_, i) => ({ ...brand, name: String(i), id: String(i) })),
    ]) expect(() => validateDesign({ ...doc(), styleTokens })).toThrow()
    const ref = { field: 'color', tokenId: brand.id }
    for (const tokenRefs of [
      null, [ref, ref], [{ ...ref, tokenId: 'missing' }], [{ ...ref, field: 'width' }],
      [{ ...ref, field: 'padding' }], [{ ...ref, field: '__proto__' }], [{ ...ref, value: 1 }],
    ]) expect(() => validateDesign({ ...doc(), pages: [{ id: 'p', name: '首页', nodes: [{ ...linked, tokenRefs }] }] })).toThrow()
  })

  it('跨页引用禁止先删再补；批量解绑、删除可撤销，历史不保留命令的可变对象', () => {
    const initial = doc()
    initial.pages.push({ id: 'b', name: '详情', nodes: [linked] })
    const history = createHistory(initial)
    const remove: Command = { type: 'styleTokens', styleTokens: [inset] }
    const change: Command = { type: 'styleTokens', styleTokens: [{ ...brand, value: '#ffcc00' }, inset] }
    expect(() => history.dispatch('p', remove)).toThrow(/引用/)
    expect(() => history.dispatch('p', { type: 'batch', commands: [remove, change] })).toThrow(/引用/)
    history.dispatch('p', change)
    change.styleTokens[0].name = '不应写入'
    expect(history.doc.styleTokens?.[0]).toMatchObject({ name: '品牌', value: '#ffcc00' })
    history.dispatch('b', { type: 'batch', commands: [patch(linked, { tokenRefs: [] }), remove] })
    expect(history.doc.styleTokens).toEqual([inset])
    history.undo()
    expect(history.doc.pages[1].nodes[0].tokenRefs).toEqual(linked.tokenRefs)
    history.undo()
    expect(history.doc).toBe(initial)
    expect(() => history.dispatch('b', patch(linked, { tokenRefs: [{ field: 'color', tokenId: 'pad' }] }))).toThrow()
    expect(history.canRedo).toBe(true)
  })

  it('实例覆盖和变体优先于源令牌；实例令牌优先于源断点，保留实例自身断点和无绑定分支', () => {
    const source = { ...linked, reusable: true, variants: [{ id: 'a', name: '变体', style: { color: '#333333' } }] }
    const item = makeInstance(source)
    const variant = { ...item, variantId: 'a' }
    const tokens = new Map([[brand.id, brand]])
    const plain = makeNode('text')
    const result = projectStyles([plain, linked, resolveInstance(variant, source)], tokens)
    expect(result[0]).toBe(plain)
    expect(result[1].style.color).toBe(brand.value)
    expect(result[1].mobile?.color).toBe('#222222')
    expect(result[2].style.color).toBe('#333333')
    expect(linked.style.color).toBe('#000000')
    const override = { ...item, tokenRefs: linked.tokenRefs, tablet: { color: '#444444' } }
    const copy = applyCommand(doc(source, override), 'p', { type: 'detach', id: item.id }).pages[0].nodes[1]
    expect(copy.tokenRefs).toEqual(linked.tokenRefs)
    expect(copy.mobile?.color).toBeUndefined()
    expect(copy.tablet?.color).toBe('#444444')
    expect(projectStyles([copy], tokens)[0].style.color).toBe(brand.value)
  })
})

describe('组件属性', () => {
  const detail = makeNode('section')
  const title: ComponentProp = { id: 'title', name: '标题', targetId: linked.id, kind: 'text' }
  const show: ComponentProp = { id: 'show', name: '展开', targetId: detail.id, kind: 'visible' }
  const source = { ...component(linked, detail), componentProps: [title, show] }
  const item = { ...makeInstance(source), propValues: [{ id: 'title', value: '{{name}}' }, { id: 'show', value: false }] }
  it('解析可见性与文本，保留变量计数；复制实例和解绑不泄漏属性定义', () => {
    const original = { ...doc(source, item), variables: [{ key: 'name', value: '示例' }] }
    expect(bindingCounts(original).get('name')).toBe(1)
    expect(() => applyCommand(original, 'p', { type: 'variables', variables: [] })).toThrow(/引用/)
    const copy = applyCommand(original, 'p', { type: 'duplicate', id: item.id }).pages[0].nodes[2]
    expect(copy.propValues).toEqual(item.propValues)
    expect(copy.propValues?.[0]).not.toBe(item.propValues[0])
    const detached = applyCommand(original, 'p', { type: 'detach', id: item.id }).pages[0].nodes[1]
    expect(detached.children[0].text).toBe('{{name}}')
    expect(detached.children[1].hidden).toBe(true)
    expect(detached.componentProps).toBeUndefined()
    expect(detached.allowNested).toBeUndefined()
    expect(detail.hidden).toBeUndefined()
  })
  it('保护已赋值定义和目标图层；先重置再移除可在同一批次完成', () => {
    const history = createHistory(doc(source, item))
    const drop = patch(source, { componentProps: [] })
    const remove: Command = { type: 'remove', id: linked.id }
    for (const command of [
      drop, remove, { type: 'move', id: detail.id, to: { parentId: null, index: 0 } },
      { type: 'batch', commands: [drop, patch(source, { componentProps: [title, show] })] },
      patch(item, { textOverrides: [{ id: linked.id, text: '冲突' }] }),
      patch(item, { propValues: [{ id: 'show', value: 'true' }] }),
    ] satisfies Command[]) expect(() => history.dispatch('p', command)).toThrow()
    history.dispatch('p', { type: 'batch', commands: [patch(item, { propValues: [] }), drop, remove] })
    expect(history.doc.pages[0].nodes[0].children).toEqual([detail])
  })
  it('解组只保护容器自身的显隐引用，不能用同一 ID 替换目标', () => {
    const panel = { ...detail, children: [makeNode('text')] }
    const before = doc({ ...source, children: [linked, panel] }, item)
    expect(() => applyCommand(before, 'p', {
      type: 'batch',
      commands: [
        { type: 'ungroup', id: panel.id },
        { type: 'insert', node: detail, to: { parentId: source.id, index: 0 } },
      ],
    })).toThrow(/组件属性/)
  })
  it('定义不得穿透实例，根显隐、同目标、跨源和错误类型均无效', () => {
    for (const componentProps of [
      [{ ...show, targetId: source.id }], [{ ...title, targetId: detail.id }],
      [title, { ...show, targetId: title.targetId }], [show, { ...title, id: show.id }],
      [{ ...title, targetId: 'missing' }],
    ]) expect(() => validateDesign(doc({ ...source, componentProps }))).toThrow()
    const outer = { ...component(item), componentProps: [title] }
    expect(() => validateDesign(doc(source, outer))).toThrow(/目标/)
    for (const propValues of [
      [{ id: 'other', value: false }], [{ id: 'show', value: 0 }], [{ id: 'title', value: ' ' }],
      [{ id: 'title', value: '𠮷'.repeat(501) }], [item.propValues[0], item.propValues[0]],
    ]) expect(() => validateDesign({ ...doc(), pages: [{ id: 'p', name: '页', nodes: [source, { ...item, propValues }] }] })).toThrow()
  })
})

describe('嵌套复用', () => {
  it('跨页前向引用、五层路径合法；直接、间接成环或六层路径均拒绝', () => {
    const inner = component()
    const chain = [inner]
    for (let i = 0; i < 4; i++) chain.unshift(component(makeInstance(chain[0])))
    const first = makeInstance(chain[0])
    const original = doc(first)
    original.pages.push({ id: 'q', name: '组件', nodes: chain })
    validateDesign(original)
    const history = createHistory(original)
    for (const target of [inner, chain[1]])
      expect(() => history.dispatch('q', {
        type: 'insert', node: makeInstance(target), to: { parentId: inner.id, index: 0 },
      })).toThrow(/循环/)
    const sixth = component(first)
    expect(() => validateDesign(doc(makeInstance(sixth), sixth, ...chain))).toThrow(/5 层/)
    expect(() => validateDesign(doc({ ...sixth, allowNested: false }, ...chain))).toThrow(/开启嵌套/)
    expect(history.doc).toBe(original)
  })
  it('按出现次数累计源内真实实例和外层投影；3000 恰好放行，超出一层原子拒绝', () => {
    const leaf = component(...Array.from({ length: 97 }, () => makeNode('heading')))
    const parent = component(makeInstance(leaf))
    const single = component()
    const original = doc(leaf, parent, single, makeInstance(single), makeInstance(single),
      ...Array.from({ length: 29 }, () => makeInstance(parent)))
    validateDesign(original)
    expect(() => applyCommand(original, 'p', { type: 'duplicate', id: original.pages[0].nodes[3].id })).toThrow(/3000/)
    expect(() => applyCommand(original, 'p', { type: 'remove', id: leaf.id })).toThrow(/关联/)
  })
})
