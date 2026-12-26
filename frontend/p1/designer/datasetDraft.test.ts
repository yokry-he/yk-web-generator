// @vitest-environment happy-dom
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { createHistory } from './engine'
import { specification } from '../visitor/specification'
import { makeWidget } from './widgets'
import { readData } from './dataset'
import { draftTable, projectDraft, removeColumn } from './datasetDraft'
import DatasetGrid from './DatasetGrid.vue'
import { reactive } from 'vue'

enableAutoUnmount(afterEach)
const config = makeWidget('table').widget!
describe('可编辑的数据集草稿', () => {
  it('更换数据源时保留仍存在的数值列，即使该列排在第一位', () => {
    const data = readData('内容\t主题\n10\t展览')
    const table = draftTable(config, data)
    expect(projectDraft(table, 'table').items).toEqual([{ label: '展览', value: '10' }])
  })
  it('新增、修改和删除行列均不改变原配置', async () => {
    const table = reactive(draftTable(config))
    const view = mount(DatasetGrid, { attachTo: document.body, props: { table } })
    const action = (name: string) => view.findAll('button').find((b) =>
      b.text() === name || b.attributes('aria-label') === name)!.trigger('click')
    await action('新增列')
    await view.get('[aria-label="第 3 列名称"]').setValue('场次')
    await action('新增行')
    await view.get('[aria-label="第 4 行第 1 列"]').setValue('夜场')
    await view.get('[aria-label="第 4 行第 3 列"]').setValue('两场')
    table.value = 2
    await action('删除第 2 列')
    expect(table.value).toBe(1)
    expect(projectDraft(table, 'table').items[3]).toEqual({ label: '夜场', value: '两场' })
    await action('删除第 4 行')
    expect(table.rows).toHaveLength(3)
    expect(config.items).toHaveLength(3)
    expect(config.items[0].value).toBe('展厅导览')
  })
  it('校验重名、同列、缺值、行数和图表数值，允许修复后再应用', () => {
    const table = draftTable(config, readData('[{"时间":"今早","人数":false,"地点":null}]'))
    expect(() => projectDraft(table, 'chart')).toThrow('数字')
    table.value = 2
    expect(() => projectDraft(table, 'table')).toThrow('第 1 行')
    table.value = 0
    expect(() => projectDraft(table, 'table')).toThrow('不同')
    table.keys[2] = ' 时间 '
    expect(() => projectDraft(table, 'table')).toThrow('列名')
    removeColumn(table, 2)
    table.value = 1
    table.rows[0][1] = 0
    expect(projectDraft(table, 'chart').items[0].value).toBe('0')
    table.rows = Array(101).fill(table.rows[0])
    expect(() => projectDraft(table, 'table')).toThrow('100')
  })
  it('只将两列交给历史和交付校验，撤销可恢复原表', () => {
    const node = makeWidget('table')
    const history = createHistory({ schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes: [node] }] })
    const draft = draftTable(config, readData('[{"备注":"不保存","名称":"上午","场次":2}]'))
    draft.label = 1
    draft.value = 2
    removeColumn(draft, 0)
    draft.keys.push('未选字段')
    draft.rows[0].push('不保存')
    const { items, label, value } = projectDraft(draft, 'table')
    const dataset = { label, value, pageSize: 5, searchable: true, sortable: true }
    history.dispatch('p', { type: 'patch', id: node.id, patch: { widget: { ...config, items, dataset } } })
    expect(history.doc.pages[0].nodes[0].widget?.items).toEqual([{ label: '上午', value: '2' }])
    expect(JSON.stringify(history.doc)).not.toContain('不保存')
    expect(() => specification(history.doc)).not.toThrow()
    history.undo()
    expect(history.doc.pages[0].nodes[0].widget).toEqual(config)
  })
})
