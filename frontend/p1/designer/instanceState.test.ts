import { expect, it } from 'vitest'
import { createHistory } from './engine'
import { instanceOwner, stateChanges } from './instanceState'
import { resolveInstance } from './instances'
import type { DesignDoc, DesignNode } from './model'
import { variantMasks } from './variant'

const button: DesignNode = {
  id: 'button', kind: 'button', text: '默认', style: {}, children: [], reusable: true,
  variants: [{ id: 'light', name: '浅色', style: { radius: 8, color: '#334455' } }],
  componentProps: [{ id: 'caption', name: '操作', targetId: 'button', kind: 'text' }],
}
const inner: DesignNode = {
  id: 'inner', sourceId: 'button', kind: 'instance', text: '', children: [], customText: '旧文案',
  style: { radius: 0, buttonMode: 'disabled' }, mobile: { color: '#ffffff' },
}
const card: DesignNode = {
  id: 'card', kind: 'section', text: '卡片', style: {}, reusable: true, allowNested: true, children: [inner],
}
const outer: DesignNode = { id: 'outer', sourceId: 'card', kind: 'instance', text: '', style: {}, children: [] }
const doc: DesignDoc = {
  schemaVersion: 2,
  pages: [{ id: 'home', name: '首页', nodes: [outer] }, { id: 'source', name: '组件页', nodes: [card, button] }],
}

it('跨页嵌套实例状态一次应用和撤销，只迁移已编辑的旧文案，不展开外层实例', () => {
  expect(instanceOwner(doc, inner.id)).toContain('关联 1 个外层实例')
  expect(instanceOwner(doc, outer.id)).toBeUndefined()
  const patch = stateChanges(inner, {
    ...inner, variantId: 'light', style: { radius: 0 }, customText: '', propValues: [{ id: 'caption', value: '新文案' }],
  })
  const history = createHistory(doc)
  history.dispatch('source', { type: 'patch', id: inner.id, patch })
  const next = history.doc.pages[1].nodes[0].children[0]
  expect(history.doc.pages[0].nodes[0]).toBe(outer)
  expect(history.doc.pages[1].nodes[1]).toBe(button)
  expect(resolveInstance(next, button)).toMatchObject({
    text: '新文案', style: { radius: 0, color: '#334455' }, mobile: inner.mobile,
  })
  expect(next.style.buttonMode).toBeUndefined()
  expect(variantMasks(next, button.variants![0].style)).toEqual(['文字色（手机）', '圆角'])
  history.undo()
  expect(history.doc).toBe(doc)
  expect(history.canUndo).toBe(false)
})

it('改回原值不产生补丁，显隐 false 和清除旧子层文案仍是有效差异', () => {
  const values = [{ id: 'a', value: false }, { id: 'b', value: '描述' }]
  const node = { ...outer, propValues: values }
  expect(stateChanges(node, { ...node, variantId: '', textOverrides: [], propValues: [...values].reverse() })).toEqual({})
  expect(stateChanges({ ...outer, textOverrides: [{ id: 'old', text: '原文' }] }, {
    ...node, textOverrides: [],
  })).toEqual({ propValues: values, textOverrides: [] })
})
