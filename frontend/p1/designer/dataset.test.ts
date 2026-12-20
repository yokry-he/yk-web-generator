// @vitest-environment happy-dom
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, it, expect } from 'vitest'
import { readData, projectRows } from './dataset'
import { createHistory, validateDesign } from './engine'
import { makeWidget } from './widgets'
import WidgetBlock from './WidgetBlock.vue'
import type { DesignDoc, WidgetConfig } from './model'
enableAutoUnmount(afterEach)
const dataset = { label: '月份', value: '计数', pageSize: 1, searchable: true, sortable: true }
const table = readData('月份\t计数\n一月\t10\n二月\t2')
const config: WidgetConfig = { kind: 'table', items: projectRows(table, '月份', '计数', 'table'), dataset }
function doc(widget: WidgetConfig): DesignDoc {
  return {
    schemaVersion: 2,
    pages: [{ id: 'p', name: '首页', nodes: [{ ...makeWidget('table'), id: 'widget', widget }] }],
  }
}
describe('组件本地数据源', () => {
  it('映射两列并抛弃未选内容，保留零和空文本', () => {
    const raw = readData('[{"名":"晨间","量":0,"附加":"备注"}]')
    expect(projectRows(raw, '名', '量', 'chart')).toEqual([{ label: '晨间', value: '0' }])
    expect(projectRows(readData('名\t值\r\na\t'), '名', '值', 'table')[0].value).toBe('')
    expect(() => projectRows(raw, '名', '名', 'table')).toThrow('不同')
    expect(() => projectRows(raw, '量', '名', 'chart')).toThrow('数字')
    expect(() => readData('[{"a":"a","b":3},null]')).toThrow()
    expect(() => readData('a\tb\n1')).toThrow('列数')
    expect(() => readData('a\ta\n1\t2')).toThrow('列名')
    expect(() => readData('\ta\tb\n1\t2')).toThrow('列数')
    expect(() => readData('表'.repeat(90000))).toThrow('256 KB')
    expect(readData('\uFEFF  [{"列":1,"值":2}]').keys).toEqual(['列', '值'])
  })
  it('限制条目和显示组件，数据集的单项改动能撤销', () => {
    const items = Array.from({ length: 100 }, () => config.items[0])
    expect(() => validateDesign(doc({ ...config, items }))).not.toThrow()
    expect(() => validateDesign(doc({ ...config, items: items.concat(items[0]) }))).toThrow()
    expect(() => validateDesign(doc({ ...config, kind: 'tabs' }))).toThrow()
    expect(() => validateDesign(doc({ ...config, dataset: { ...dataset, pageSize: 0 } }))).toThrow()
    const h = createHistory(doc(config))
    const next = { ...config, dataset: { ...dataset, pageSize: 2 } }
    h.dispatch('p', { type: 'patch', id: 'widget', patch: { widget: next } })
    next.dataset.pageSize = 10
    const current = () => h.doc.pages[0].nodes[0].widget?.dataset
    expect(current()?.pageSize).toBe(2)
    h.undo()
    expect(current()?.pageSize).toBe(1)
  })
  it('访客筛选分页和数字排序不修改源数据，编辑状态不继承访客查询', async () => {
    const view = mount(WidgetBlock, { props: { config, assets: {}, preview: true } })
    const first = () => view.get('.widget-row-label').text()
    expect(first()).toBe('一月')
    await view.get('[aria-label="下一页"]').trigger('click')
    expect(first()).toBe('二月')
    await view.get('[aria-label="按数值升序"]').trigger('click')
    expect(first()).toBe('二月')
    await view.get('input').setValue('未找到')
    expect(view.text()).toContain('没有匹配的数据')
    await view.setProps({ preview: false })
    expect(first()).toBe('一月')
    expect(config.items[0].value).toBe('10')
  })
})
