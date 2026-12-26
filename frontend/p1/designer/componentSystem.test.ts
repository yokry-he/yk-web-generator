import { expect, it } from 'vitest'
import { componentDependencies } from './componentDependencies'
import { exposurePlan } from './componentExposure'
import { componentIndex } from './componentImpact'
import { componentSync } from './componentSync'
import { createHistory, validateDesign } from './engine'
import { resolveInstance } from './instances'
import type { DesignDoc, DesignNode } from './model'
import { composeAppearance } from './variantComposition'

const title: DesignNode = { id: 'title', kind: 'heading', text: '标题', children: [], style: {} }
const badge: DesignNode = { ...title, id: 'badge', reusable: true, text: '标志' }
const slot: DesignNode = { ...title, id: 'slot', kind: 'instance', text: '', sourceId: badge.id }
const inner: DesignNode = {
  ...title, id: 'inner', kind: 'section', reusable: true, allowNested: true,
  children: [title, slot, { ...slot, id: 'second' }],
  componentProps: [{ id: 'name', name: '姓名', targetId: title.id, kind: 'text' }],
}
const outer: DesignNode = {
  ...inner, id: 'outer', children: [inner],
  componentProps: [{ id: 'old', name: '旧名', targetId: title.id, kind: 'text' }],
}
const instance = { ...slot, id: 'copy', sourceId: outer.id, propValues: [{ id: 'old', value: '实例' }] }
const doc: DesignDoc = { schemaVersion: 2, pages: [
  { id: 'home', name: '首页', nodes: [outer, instance] },
  { id: 'detail', name: '详情', nodes: [badge] },
] }

it('双向按层显示内嵌源与跨页插槽，同源引用保留两条边但只展开一次', () => {
  validateDesign(doc)
  const index = componentIndex(doc)
  const graph = componentDependencies(index, outer.id, false)
  expect(graph.count).toBe(2)
  expect(graph.rows.map(row => [row.depth, row.site.id, row.destination?.page.id])).toEqual([
    [1, 'inner', 'home'], [2, 'slot', 'detail'], [2, 'second', 'detail'],
  ])
  expect(componentDependencies(index, badge.id, true).rows.map(row => row.depth)).toEqual([1, 1, 2])
})

it('回边不无限展开，实际循环仍由引擎拒绝', () => {
  const loop = { ...outer, children: [...outer.children, { ...slot, id: 'loop', sourceId: outer.id }] }
  const invalid = { ...doc, pages: [{ ...doc.pages[0], nodes: [loop, badge] }] }
  expect(componentDependencies(componentIndex(invalid), outer.id, false).rows).toHaveLength(4)
  expect(() => validateDesign(invalid)).toThrow(/循环/)
})

it('按真实目标同步外层名称，保留覆盖、可撤销重做', () => {
  const history = createHistory(doc)
  const fields = exposurePlan(outer, 'inner', ['name']).build()
  expect(fields).toEqual([{ ...inner.componentProps![0], id: 'old' }])
  history.dispatch('home', { type: 'patch', id: outer.id, patch: { componentProps: fields } })
  const saved = history.doc.pages[0].nodes[0]
  expect(resolveInstance(instance, saved).children[0].children[0].text).toBe('实例')
  history.undo()
  expect(history.doc).toBe(doc)
  history.redo()
  expect(history.doc.pages[0].nodes[0].componentProps).toEqual(fields)
})

it('新暴露使用独立标识，拒绝过期、锁定、跨投影、重名和超限', () => {
  const fresh = { ...outer, componentProps: [] }
  const fields = exposurePlan(fresh, 'inner', ['name']).build()!
  expect(fields[0].id).not.toBe('name')
  expect(fields[0].targetId).toBe(title.id)
  expect(exposurePlan(outer, 'inner', ['stale']).build()).toBeUndefined()
  expect(exposurePlan({ ...outer, locked: true }, 'inner', ['name']).build()).toBeUndefined()
  expect(exposurePlan(outer, 'badge', ['name']).build()).toBeUndefined()
  const existing = { ...fields[0], targetId: 'other' }
  expect(exposurePlan({ ...outer, componentProps: [existing] }, 'inner', ['name']).error).toContain('重名')
  const many = Array.from({ length: 16 }, (_, i) => ({ ...existing, name: String(i), id: 'p' + i, targetId: 't' + i }))
  expect(exposurePlan({ ...outer, componentProps: many }, 'inner', ['name']).error).toContain('16')
})

it('多变体按序叠加，按字段选来源，零值有效，不修改输入', () => {
  const variants = [
    { id: 'a', name: '基础', style: { radius: 0, opacity: 80 } },
    { id: 'b', name: '强调', style: { radius: 6, color: '#111111' } },
    { id: 'c', name: '描边', style: { radius: 9, opacity: 0, borderWidth: 1 } },
  ]
  expect(composeAppearance(variants, {}).style.radius).toBe(9)
  const result = composeAppearance(variants, { radius: 'a', opacity: 'missing' })
  expect(result.style).toEqual({ radius: 0, opacity: 0, color: '#111111', borderWidth: 1 })
  expect(result.conflicts).toHaveLength(2)
  expect(variants[2].style.radius).toBe(9)
})

it('同步保留 false，仅清除所选目标的旧文案，支持恢复跟随并拒绝跨源和锁定', () => {
  const source: DesignNode = { ...outer, componentProps: [
    ...outer.componentProps!, { id: 'show', name: '显示', kind: 'visible', targetId: inner.id },
  ] }
  const donor = { ...instance, propValues: [{ id: 'show', value: false }] }
  const target = { ...slot, sourceId: source.id, id: 'target', textOverrides: [{ id: title.id, text: '旧文案' }] }
  const plan = componentSync(source, donor, target)
  expect(plan.patch(['show'])).toEqual({ propValues: donor.propValues })
  expect(plan.patch(['old', 'show'])).toEqual({ propValues: donor.propValues, textOverrides: [] })
  expect(plan.patch(['stale'])).toBeUndefined()
  expect(componentSync(source, donor, { ...target, locked: true }).rows).toEqual([])
  expect(componentSync(source, slot, target).rows).toEqual([])
  const history = createHistory({ ...doc, pages: [{ ...doc.pages[0], nodes: [source, donor, target, badge] }] })
  history.dispatch('home', { type: 'patch', id: target.id, patch: plan.patch(['old', 'show'])! })
  const saved = history.doc.pages[0].nodes[2]
  expect(resolveInstance(saved, source).children[0].hidden).toBe(true)
  history.undo()
  expect(history.doc.pages[0].nodes[2]).toEqual(target)
})
