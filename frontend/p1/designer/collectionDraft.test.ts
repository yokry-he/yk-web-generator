// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import CollectionEditor from './CollectionEditor.vue'
import {
  addDraftCollection, addDraftField, clearPublicField, collectionError, collectionValues, editCollections,
  type DraftCollection,
} from './collectionDraft'

function fixture() {
  const drafts: DraftCollection[] = []
  addDraftCollection(drafts, 'categories')
  addDraftCollection(drafts, 'products')
  const product = drafts[1]!
  product.publish = { label: product.fields[0]!.uid, value: product.fields[1]!.uid }
  Object.assign(product.fields[2]!, { kind: 'ref', target: drafts[0]!.uid })
  return drafts
}

it('四种模板默认不公开，重复添加自动避让标识，数量有上限', () => {
  const drafts: DraftCollection[] = []
  for (const key of ['articles', 'products', 'categories', 'custom'] as const) addDraftCollection(drafts, key)
  for (let i = 0; i < 12; i++) addDraftCollection(drafts, 'custom')
  for (let i = 0; i < 8; i++) addDraftField(drafts[0]!)
  expect(drafts).toHaveLength(12)
  expect(drafts[0]!.fields).toHaveLength(8)
  const items = collectionValues(drafts)
  expect(items.every(item => !('publish' in item))).toBe(true)
  expect(collectionError(items)).toBe('')
})

it('往返无编辑态残留，重名再改名、重排后关联和公开列仍指向原对象', () => {
  const doc = collectionValues(fixture())
  const drafts = editCollections(doc)
  expect(collectionValues(drafts)).toEqual(doc)
  drafts[0]!.key = 'products'
  expect(collectionError(collectionValues(drafts))).toContain('重复')
  drafts[0]!.key = 'groups'
  const fields = drafts[1]!.fields
  fields[0]!.key = 'price'
  expect(collectionError(collectionValues(drafts))).toContain('重复')
  fields[0]!.key = 'title'
  fields.reverse()
  const result = collectionValues(drafts)
  expect(result[1]!.fields[0]!.target).toBe('groups')
  expect(result[1]!.publish).toEqual({ label: 'title', value: 'price' })
  expect(collectionError(result)).toBe('')
  expect(doc[1]!.publish!.label).toBe('name')
})

it('删除后复用同名字段不能自动公开；拒绝关联列、缺失目标和循环', () => {
  const drafts = fixture()
  const product = drafts[1]!
  const field = product.fields[0]!
  clearPublicField(product, field.uid)
  field.uid = -1
  expect(collectionError(collectionValues(drafts))).toContain('选齐')
  product.publish!.label = product.fields[2]!.uid
  expect(collectionError(collectionValues(drafts))).toContain('非关联')
  product.publish = undefined
  const other = drafts[0]!.fields[0]!
  other.kind = 'ref'
  expect(collectionError(collectionValues(drafts))).toContain('请选择关联')
  other.target = product.uid
  expect(collectionError(collectionValues(drafts))).toContain('循环')
})

it('只读模式可展开查看，但不能新建、改名、排序、删除或公开', async () => {
  const items = fixture()
  const before = collectionValues(items)
  const wrapper = mount(CollectionEditor, { props: { items, readOnly: true } })
  try {
    await wrapper.get('[aria-label="编辑字段 1 栏目名称"]').trigger('click')
    for (const action of ['新建文章集合', '删除集合', '下移字段 1', '删除字段']) {
      expect(wrapper.get('[aria-label="' + action + '"]').attributes('disabled')).toBeDefined()
    }
    expect(wrapper.get('[aria-label="集合名称"]').attributes('readonly')).toBeDefined()
    expect(wrapper.get('[aria-label="字段标识"]').attributes('readonly')).toBeDefined()
    await wrapper.get('.model-stack [role="checkbox"]').trigger('click')
    expect(collectionValues(items)).toEqual(before)
  } finally {
    wrapper.unmount()
  }
})
