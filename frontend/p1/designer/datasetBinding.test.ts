// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkDatasetSample } from './datasetBinding'
import DatasetSimulation from './datasetSimulation.vue'
import WidgetBlock from './WidgetBlock.vue'
import { liveSite } from './visitor'
import type { WidgetConfig } from './model'

enableAutoUnmount(afterEach)
afterEach(() => { vi.unstubAllGlobals() })
const fields = { label: '名称', value: '库存', feed: 'stock', pageSize: 5, searchable: true, sortable: true }
const config: WidgetConfig = { kind: 'chart', dataset: fields, items: [{ label: '发布项', value: '20' }] }
const check = (text: string) => checkDatasetSample(text, fields, 'chart')

describe('公开接口绑定的离线样例', () => {
  it('区分未提供、空数组和有效投影；字段顺序和未选列不影响结果', () => {
    expect(check(' ')).toBeUndefined()
    expect(check(' [ \n ] ')).toEqual([])
    expect(check('[{"备注":null,"库存":0,"名称":"甲"}]')).toEqual([{ label: '甲', value: '0' }])
    expect(checkDatasetSample('[{"库存":false,"名称":"甲"}]', fields, 'table')?.[0].value).toBe('false')
  })
  it('校验整个响应，指出缺失的字段和后续行的非法值', () => {
    expect(() => check('名称\t库存\n甲\t1')).toThrow('JSON')
    expect(() => check('[{')).toThrow('JSON')
    expect(() => check('[{"名称":"甲","余量":1}]')).toThrow('库存')
    expect(() => check('[{"名称":"甲","库存":1},{"名称":"乙"}]')).toThrow('第 2 行')
    expect(() => check('[{"名称":"甲","库存":1.5}]')).toThrow('数字')
    expect(() => check(JSON.stringify(Array(101).fill({ 名称: '甲', 库存: 2 })))).toThrow('100')
    expect(() => check('[' + '字'.repeat(90000) + ']')).toThrow('256 KB')
  })
  it('模拟状态切换不泄漏接口标识、不写入原配置，失败时只展示快照', async () => {
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    const view = mount(DatasetSimulation, {
      props: { config, sample: [{ label: '样例项', value: '8' }] },
      global: { provide: { [liveSite]: {} } },
    })
    const switchTo = (name: string) => view.get('[aria-label="' + name + '"]').trigger('click')
    expect(view.getComponent(WidgetBlock).props('config').dataset).not.toHaveProperty('feed')
    expect(view.get('.widget-chart').text()).toContain('样例项')
    await switchTo('加载')
    expect(view.text()).toContain('正在加载')
    await switchTo('失败')
    expect(view.get('.widget-chart').text()).toContain('发布项')
    await view.setProps({ sample: [] })
    expect(view.text()).toContain('暂无数据')
    expect(view.findComponent(WidgetBlock).exists()).toBe(false)
    expect(config.dataset?.feed).toBe('stock')
    expect(request).not.toHaveBeenCalled()
  })
})
