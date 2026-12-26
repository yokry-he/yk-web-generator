import { describe, expect, it } from 'vitest'
import type { Collection, CollectionField } from './collections'
import { readData } from './dataset'
import { checkDatasetSample } from './datasetBinding'
import { alignImportedColumns, datasetCollection, projectCollectionDraft } from './datasetCollection'
import { draftTable } from './datasetDraft'
import { makeWidget } from './widgets'

function model(kind: CollectionField['kind'] = 'number', value = 'stock-count'): Collection {
  return {
    key: 'stock', name: '库存', publish: { label: 'title', value },
    fields: [
      { key: 'internal', label: '内部备注', kind: 'body', required: false },
      { key: value, label: '余量', kind, required: true },
      { key: 'title', label: '名称', kind: 'text', required: true },
    ],
  }
}

describe('设计器 CMS 公开集合', () => {
  it('按发布键而不是展示名或字段顺序校验样例，区分空态和类型错误', () => {
    const { columns } = datasetCollection(model(), 'chart')
    expect(columns).toEqual({ label: 'title', value: 'stock-count' })
    const check = (text: string) => checkDatasetSample(text, columns!, 'chart')
    expect(check('[]')).toEqual([])
    expect(check('[{"stock-count":0,"title":"库存项"}]')).toEqual([{ label: '库存项', value: '0' }])
    expect(() => check('[{"title":"库存项","internal":4}]')).toThrow('stock-count')
    expect(() => check('[{"title":"库存项","stock-count":-4}]')).toThrow('数字')
  })
  it('表格接受文本、正文和日期，图表只接收数字数值列', () => {
    for (const kind of ['text', 'body', 'date'] as const) {
      expect(datasetCollection(model(kind), 'table').error).toBe('')
      expect(datasetCollection(model(kind), 'chart').error).toContain('数字')
    }
  })
  it('未公开、关联、缺失、同列和超长标识不产生映射，不截断键名', () => {
    const item = model()
    const invalid = [
      { ...item, publish: undefined }, model('ref'), model('text', 'a'.repeat(33)),
      { ...item, publish: { label: 'title', value: 'title' } },
      { ...item, publish: { label: 'title', value: 'absent' } },
    ]
    for (const source of invalid) {
      expect(datasetCollection(source, 'table').columns).toBeUndefined()
      expect(datasetCollection(source, 'table').error).toBeTruthy()
    }
    expect(datasetCollection(model('text', 'a'.repeat(32)), 'table').error).toBe('')
  })
  it('导入数据按完整键对定位，缺少一列时保留原选择', () => {
    const draft = draftTable(makeWidget('table').widget!, readData('internal\tstock-count\ttitle\n备注\t12\t甲'))
    expect(alignImportedColumns(draft, model().publish)).toMatchObject({ label: 2, value: 1 })
    expect(alignImportedColumns(draft, { label: 'title', value: 'absent' })).toBe(draft)
    expect(draft).toMatchObject({ label: 0, value: 1 })
  })
  it('绑定和解绑不改写草稿或快照，不保存未选列，图表仍校验原快照', () => {
    const config = makeWidget('table').widget!
    const table = draftTable(config, readData('场次\t内部\t人数\n下午\t不公开\t7'))
    table.value = 2
    const before = structuredClone(table)
    const items = [{ label: '下午', value: '7' }]
    expect(projectCollectionDraft(table, 'chart', model().publish)).toEqual({ ...model().publish, items })
    expect(projectCollectionDraft(table, 'table')).toEqual({ label: '场次', value: '人数', items })
    expect(table).toEqual(before)
    table.rows[0][2] = '七'
    expect(() => projectCollectionDraft(table, 'chart', model().publish)).toThrow('数字')
  })
})
