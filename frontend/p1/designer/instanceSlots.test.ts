import { expect, it } from 'vitest'
import { createHistory } from './engine'
import { resolveInstance } from './instances'
import { instanceParent, stateChanges } from './instanceState'
import { stateDifferences } from './instanceStateDiff'
import { nestedSlots, previewInOwner, slotValue } from './instanceSlots'
import type { DesignDoc, DesignNode } from './model'

const action: DesignNode = {
  id: 'action', kind: 'button', text: '查看', style: {}, children: [], reusable: true,
  variants: [{ id: 'dark', name: '深色', style: { background: '#223344' } }],
  componentProps: [{ id: 'title', targetId: 'action', name: '按钮文字', kind: 'text' }],
}
const inner: DesignNode = {
  id: 'inner', kind: 'instance', text: '', sourceId: 'action', customText: '旧标题',
  style: { radius: 0 }, children: [],
}
const title: DesignNode = { id: 'title', kind: 'text', text: '默认', children: [], style: {} }
const area: DesignNode = {
  id: 'area', kind: 'section', text: '操作区', children: [inner, { ...inner, id: 'other' }], style: {},
}
const card: DesignNode = {
  id: 'card', kind: 'section', text: '活动', children: [title, area], style: {}, reusable: true, allowNested: true,
  componentProps: [
    { id: 'caption', kind: 'text', name: '名称', targetId: 'title' },
    { id: 'show', kind: 'visible', name: '显示操作', targetId: 'area' },
  ],
}
const outer: DesignNode = {
  id: 'outer', kind: 'instance', sourceId: 'card', text: '', style: {}, children: [],
  textOverrides: [{ id: 'title', text: '旧文案' }], propValues: [{ id: 'show', value: false }],
}
const doc: DesignDoc = { schemaVersion: 2, pages: [
  { id: 'home', name: '首页', nodes: [outer] }, { id: 'components', name: '组件', nodes: [card, action] },
] }

it('只列出真实嵌套插槽，外层预览仅替换目标路径；同源副本、引用和原文不动', () => {
  expect(instanceParent(doc, inner.id)).toBe(card)
  expect(instanceParent(doc, outer.id)).toBeUndefined()
  expect(nestedSlots(card).map(slot => [slot.number, slot.path, slot.node.id])).toEqual([
    ['2.1', '活动 / 操作区', 'inner'], ['2.2', '活动 / 操作区', 'other'],
  ])
  const draft = { ...inner, variantId: 'dark' }
  const preview = previewInOwner(card, draft)!
  expect(preview.children[0]).toBe(title)
  expect(preview.children[1].children[0]).toBe(draft)
  expect(preview.children[1].children[1]).toBe(area.children[1])
  expect(area.children[0].variantId).toBeUndefined()
  expect(previewInOwner(card, { ...draft, sourceId: 'missing' })).toBeUndefined()
  expect(previewInOwner(card, outer)).toBeUndefined()
})

it('逐项撤回恢复旧根文案，保留变体和按钮模式，可一次撤销', () => {
  const draft: DesignNode = { ...inner, variantId: 'dark', style: { ...inner.style, buttonMode: 'disabled' },
    customText: '', propValues: [{ id: 'title', value: '新文案' }] }
  const diff = stateDifferences(action, inner, draft)
  expect(diff.map(item => item.key)).toEqual(['variant', 'mode', 'prop:title'])
  const restored = { ...draft, ...diff[2].restore() }
  const patch = stateChanges(inner, restored)
  expect(patch).toEqual({ variantId: 'dark', style: { radius: 0, buttonMode: 'disabled' } })
  const history = createHistory(doc)
  history.dispatch('components', { type: 'patch', id: inner.id, patch })
  const result = history.doc.pages[1].nodes[0].children[1].children[0]
  expect(resolveInstance(result, action)).toMatchObject({ text: '旧标题', style: { background: '#223344' } })
  history.undo()
  expect(history.doc).toBe(doc)
  expect(history.canUndo).toBe(false)
})

it('显隐 false 与跟随源不同，恢复子层旧文案不误删其它属性，逐项还原后无差异', () => {
  expect(slotValue(card, outer, card.componentProps![1]).value).toBe(false)
  const draft = { ...outer, textOverrides: [], propValues: [{ id: 'caption', value: '旧文案' }] }
  const changes = stateDifferences(card, outer, draft)
  expect(changes[0]).toMatchObject({ before: '旧文案：旧文案', after: '覆盖：旧文案' })
  expect(changes[1]).toMatchObject({ before: '覆盖：隐藏', after: '跟随源：显示' })
  const next = { ...draft, ...changes[1].restore() }
  expect(resolveInstance(next, card).children[1].hidden).toBe(true)
  const final = { ...next, ...stateDifferences(card, outer, next)[0].restore() }
  expect(stateChanges(outer, final)).toEqual({})
  expect(stateDifferences(card, outer, final)).toEqual([])
})
