import { it, expect } from 'vitest'
import { createHistory } from './engine'
import { validateCollections, type Collection } from './collections'

function model(key: string, ref?: string): Collection {
  const item: Collection = {
    key, name: '栏目',
    fields: [
      { key: 'title', label: '标题', kind: 'text', required: true },
      { key: 'rank', label: '排序', kind: 'number', required: false },
    ],
    publish: { label: 'title', value: 'rank' },
  }
  if (ref) item.fields.push({ key: 'category', label: '栏目', kind: 'ref', required: true, target: ref })
  return item
}
it('项目模型独立于输入草稿，保存、撤销、重做和清空均为单步', () => {
  const history = createHistory({schemaVersion: 1, pages:[{id:'p',name:'示例',nodes:[]}]})
  const collections = [model('posts', 'cats'), model('cats')]
  history.dispatch('p',{type:'collections',collections})
  collections[0]!.name = '已改'
  expect(history.doc.collections?.[0]?.name).toBe('栏目')
  history.undo()
  expect(history.doc.collections).toBeUndefined()
  history.redo()
  expect(history.doc.collections).toHaveLength(2)
  history.dispatch('p',{type:'collections',collections:[]})
  expect(history.doc.collections).toBeUndefined()
})
it('不允许无效的关联、重复标识、私有结构和越权列', () => {
  for (const bad of [
    [model('x', 'y'), model('y', 'x')], [model('x','y')], [model('x'),model('x')],
    [model('constructor')], [{...model('x'), secret:'extra'}],
    [{...model('x','y'),publish:{label:'title',value:'category'}},model('y')],
    [{...model('x'),publish:{label:'title',value:'title'}}],
  ]) expect(() => validateCollections(bad)).toThrow()
})
