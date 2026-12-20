import { describe, expect, it } from 'vitest'
import { applyCommand, createHistory, makeNode, validateDesign } from './engine'
import { makeInstance, resolveInstance } from './instances'
import type { DesignDoc, DesignNode, ComponentVariant, NodePatch } from './model'

function project() {
  const source: DesignNode = {
    ...makeNode('button'),
    id: 'src',
    reusable: true,
    style: { background: '#ff0000', buttonMode: 'toggle', hoverColor: '#fafafa' },
    mobile: { radius: 8, color: '#333333', background: '#ffffff', fontSize: 16 },
    variants: [{ id: 'dark', name: '深色', style: { background: '#123456', radius: 5, color: '#ffffff' } }],
  }
  const instance: DesignNode = {
    ...makeInstance(source),
    id: 'copy',
    variantId: 'dark',
    style: { radius: 7 },
    mobile: { color: '#fedcba' },
  }
  const doc: DesignDoc = {
    schemaVersion: 2,
    pages: [
      { id: 'first', name: '首页', nodes: [source] },
      { id: 'second', name: '详情', nodes: [instance] },
    ],
  }
  return { doc, source, instance }
}
const patch = (id: string, patch: NodePatch) => ({ type: 'patch' as const, id, patch })

describe('源组件外观变体', () => {
  it('按实例断点、实例通用、变体、源断点、源通用样式解析，解绑后不丢外观', () => {
    const { doc, source, instance } = project()
    validateDesign(doc)
    const resolved = resolveInstance(instance, source)
    expect(resolved.style).toMatchObject({
      background: '#123456',
      radius: 7,
      color: '#ffffff',
      buttonMode: 'toggle',
    })
    expect(resolved.mobile).toEqual({ color: '#fedcba', fontSize: 16 })
    expect(source.mobile?.radius).toBe(8)
    const detached = applyCommand(doc, 'second', { type: 'detach', id: 'copy' })
    validateDesign(detached)
    const node = detached.pages[1].nodes[0]
    expect(node).toMatchObject({ kind: 'button', style: resolved.style, mobile: resolved.mobile })
    expect(node.variants).toBeUndefined()
    expect(node.variantId).toBeUndefined()
    expect(resolveInstance({ ...instance, variantId: '' }, source).mobile?.background).toBe('#ffffff')
  })
  it('修改联动、历史快照隔离，不变命令不产生新文档', () => {
    const { doc, source, instance } = project()
    const history = createHistory(doc)
    const variants: ComponentVariant[] = [{ id: 'dark', name: '强调', style: { radius: 4, color: '#222222' } }]
    history.dispatch('first', patch('src', { variants }))
    const after = history.doc
    history.dispatch('first', patch('src', { variants: structuredClone(variants) }))
    expect(history.doc).toBe(after)
    variants[0].style.color = '#555555'
    expect(resolveInstance(instance, after.pages[0].nodes[0]).style.color).toBe('#222222')
    history.undo()
    expect(history.doc.pages[0].nodes[0]).toEqual(source)
    history.redo()
    expect(history.doc).toBe(after)
    const duplicate = applyCommand(after, 'first', { type: 'duplicate', id: 'src' })
    expect(duplicate.pages[0].nodes[1].variants).toBeUndefined()
    validateDesign(duplicate)
  })
  it('校验跨页引用且拒绝仍有引用的删除；切换后可删除', () => {
    const { doc } = project()
    expect(() => applyCommand(doc, 'first', patch('src', { variants: [] }))).toThrow(/变体/)
    expect(() => applyCommand(doc, 'second', patch('copy', { variantId: 'bad' }))).toThrow(/变体/)
    const base = applyCommand(doc, 'second', patch('copy', { variantId: '' }))
    const removed = applyCommand(base, 'first', patch('src', { variants: [] }))
    validateDesign(removed)
    const detached = applyCommand(removed, 'second', { type: 'detach', id: 'copy' })
    validateDesign(applyCommand(detached, 'first', patch('src', { reusable: false })))
  })
  it('限制标识、名称、样式范围与归属', () => {
    const { doc, source } = project()
    const v = source.variants![0]
    for (const variants of [
      [v, v],
      [v, { ...v, id: 'v2', name: ' 深色 ' }],
      [{ ...v, name: '字'.repeat(33) }],
      [{ ...v, id: '?' }],
      [{ ...v, style: {} }],
      [{ ...v, style: { width: 5 } }],
      [{ ...v, style: { radius: 300 } }],
      Array.from({ length: 9 }, (_, i) => ({ ...v, id: 'v' + i, name: 'v' + i })),
    ]) {
      expect(() =>
        applyCommand(doc, 'first', patch('src', { variants: variants as ComponentVariant[] })),
      ).toThrow()
    }
    expect(() => applyCommand(doc, 'second', patch('copy', { variants: [v] }))).toThrow()
    expect(() => applyCommand(doc, 'first', patch('src', { variantId: 'dark' }))).toThrow()
    for (const style of [
      { buttonMode: 'invalid' },
      { hoverColor: 'red' },
      { selectedBackground: 1 },
      { disabledColor: '#12345' },
    ]) {
      expect(() => applyCommand(doc, 'first', patch('src', { style } as NodePatch))).toThrow(/样式/)
    }
  })
})
