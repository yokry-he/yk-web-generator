import { expect, it } from 'vitest'
import { componentImpact, nestingSlots } from './componentImpact'
import { componentDifferences, planComponentUpdate, protectedChanges } from './componentUpdate'
import { parseComponent, exportComponent } from './componentFile'
import { createHistory, makeNode } from './engine'
import { makeInstance, resolveInstance } from './instances'
import type { DesignDoc, PropValue } from './model'

function fixture(prefix: string) {
  const title = { ...makeNode('heading'), text: prefix }
  const nested = { ...makeNode('section'), hidden: prefix === '外部', children: [title] }
  const root = {
    ...makeNode('section'), reusable: true, children: [nested],
    variants: [{ id: crypto.randomUUID(), name: '重点', style: { radius: prefix === '外部' ? 12 : 4 } }],
    componentProps: [
      { id: crypto.randomUUID(), kind: 'text' as const, name: '标题', targetId: title.id },
      { id: crypto.randomUUID(), kind: 'visible' as const, name: '信息', targetId: nested.id },
    ],
  }
  const instance = {
    ...makeInstance(root), variantId: root.variants[0].id,
    propValues: [{ id: root.componentProps[0].id, value: '本地覆盖' }] as PropValue[],
  }
  const owner = { ...makeNode('section'), reusable: true, allowNested: true, children: [instance] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [
    { id: 'a', name: '首页', nodes: [root, owner] },
    { id: 'b', name: '联系', nodes: [makeInstance(owner), makeInstance(root)] },
  ] }
  return { doc, root, title, nested, owner, instance }
}

it('逐层追踪直接与间接引用，变体仅包含实际选择该变体的分支', () => {
  const { doc, root, nested } = fixture('本地')
  createHistory(doc)
  const all = componentImpact(doc, root.id)
  expect(all).toMatchObject({ direct: 2, pages: 2, overridden: 1 })
  expect(all.rows).toHaveLength(3)
  const selected = componentImpact(doc, root.id, root.variants[0].id)
  expect(selected.direct).toBe(1)
  expect(selected.rows).toHaveLength(2)
  expect(nestingSlots(root).map((entry) => entry.value)).toEqual([root.id, nested.id])
  nested.locked = true
  expect(nestingSlots(root)).toHaveLength(1)
  nested.locked = false
  nested.reusable = true
  expect(nestingSlots(root)).toHaveLength(1)
})

it('只更新勾选的同名属性和变体，保持本地标识、覆盖与未选内容，一次撤销', () => {
  const remote = fixture('外部')
  const file = parseComponent(exportComponent(remote.doc, remote.root.id))
  const { doc, root, instance } = fixture('本地')
  const history = createHistory(doc)
  const rows = componentDifferences(doc, 'a', root.id, file)
  expect(rows.map((row) => row.name)).toEqual(['属性 · 标题', '属性 · 信息', '变体 · 重点'])
  const plan = planComponentUpdate(doc, 'a', root.id, file, [rows[0].key, rows[2].key])
  expect(plan.updated.variants?.[0]).toMatchObject({ id: root.variants[0].id, style: { radius: 12 } })
  expect(plan.updated.children[0].hidden).toBe(false)
  expect(plan.updated.children[0].children[0].text).toBe('外部')
  expect(resolveInstance(instance, plan.updated).children[0].children[0].text).toBe('本地覆盖')
  expect(root.children[0].children[0].text).toBe('本地')
  history.dispatch('a', plan.command)
  expect(history.doc).toEqual(plan.next)
  history.undo()
  expect(history.doc).toBe(doc)
  history.redo()
  expect(history.doc).toEqual(plan.next)
})

it('拒绝失效选择、跨页错配、被锁定的目标和变量冲突，不做部分更新', () => {
  const remote = fixture('外部')
  remote.title.text = '{{brand}}'
  remote.doc.variables = [{ key: 'brand', value: '品牌' }]
  const file = parseComponent(exportComponent(remote.doc, remote.root.id))
  const { doc, root, nested } = fixture('本地')
  nested.locked = true
  const rows = componentDifferences(doc, 'a', root.id, file)
  expect(rows[0].reason).toContain('变量')
  expect(rows[1].reason).toContain('锁定')
  expect(() => planComponentUpdate(doc, 'a', root.id, file, rows.map((row) => row.key))).toThrow('不可编辑')
  expect(() => planComponentUpdate(doc, 'a', root.id, file, ['missing'])).toThrow('失效')
  expect(() => planComponentUpdate(doc, 'b', root.id, file, [rows[2].key])).toThrow('当前页')
})

it('同名变体按字段合并，未勾选的删除项、本地 ID、命名属性和断点覆盖均保留', () => {
  const remote = fixture('外部')
  remote.root.variants[0].name = ' 重点 '
  Object.assign(remote.root.variants[0].style, { opacity: 0 })
  const file = parseComponent(exportComponent(remote.doc, remote.root.id))
  const { doc, root, instance } = fixture('本地')
  Object.assign(root.variants[0].style, { borderWidth: 0 })
  Object.assign(instance, { mobile: { radius: 0 }, style: { opacity: 60 } })
  instance.propValues.push({ id: root.componentProps[1].id, value: false })
  const history = createHistory(doc)
  const rows = componentDifferences(doc, 'a', root.id, file)
  const keys = rows.map(row => row.key)
  const key = keys[2]
  expect(protectedChanges(rows[0], root, instance, [])).toEqual(['标题'])
  expect(protectedChanges(rows[1], root, instance, [])).toEqual(['信息'])
  expect(protectedChanges(rows[2], root, instance, ['opacity'])).toEqual(['圆角（手机）'])
  expect(protectedChanges(rows[2], root, makeInstance(root), [])).toEqual([])
  const plan = planComponentUpdate(doc, 'a', root.id, file, keys, new Map([[key, ['borderWidth']]]))
  expect(plan.updated.variants).toEqual([{ ...root.variants[0], style: { radius: 12, opacity: 0, borderWidth: 0 } }])
  history.dispatch('a', plan.command)
  expect(resolveInstance(instance, plan.updated)).toMatchObject({
    style: { opacity: 60 }, mobile: { radius: 0 },
    children: [{ hidden: true, children: [{ text: '本地覆盖' }] }],
  })
  history.undo()
  expect(history.doc).toBe(doc)
  expect(() => planComponentUpdate(doc, 'a', root.id, file, keys, new Map([[key, ['color']]]))).toThrow('失效')
  expect(() => planComponentUpdate(doc, 'a', root.id, file, keys,
    new Map([[key, ['opacity', 'radius', 'borderWidth']]]))).toThrow('没有需要更新')
})

it('名额不足时不部分新增，满额仍可替换已有变体', () => {
  const remote = fixture('外部')
  for (const name of ['新增一', '新增二'])
    remote.root.variants.push({ id: crypto.randomUUID(), name, style: { radius: 1 } })
  const file = parseComponent(exportComponent(remote.doc, remote.root.id))
  const { doc, root } = fixture('本地')
  for (let i = 1; i < 7; i++) root.variants.push({ id: crypto.randomUUID(), name: '样式' + i, style: { radius: i } })
  const keys = componentDifferences(doc, 'a', root.id, file).map(row => row.key)
  expect(() => planComponentUpdate(doc, 'a', root.id, file, keys)).toThrow('名额')
  expect(root.variants).toHaveLength(7)
  root.variants.push({ id: crypto.randomUUID(), name: '最后', style: { radius: 7 } })
  const rows = componentDifferences(doc, 'a', root.id, file)
  expect(rows.filter(row => row.reason)).toHaveLength(2)
  const plan = planComponentUpdate(doc, 'a', root.id, file, [keys[2]])
  expect(plan.updated.variants?.[0].style.radius).toBe(12)
})
