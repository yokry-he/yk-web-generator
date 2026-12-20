// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { makeNode } from './engine'
import InspectorPanel from './InspectorPanel.vue'
import InspectorSearch from './InspectorSearch.vue'
import { detailItems, searchProperties, type InspectorItem } from './inspectorSearch'

enableAutoUnmount(afterEach)

describe('属性搜索', () => {
  it('兼容 CSS 拼写与常用别名，按精确匹配、部分匹配、分组排序', () => {
    const items = [
      { group: '定位与尺寸', label: '最大宽度', key: 'maxWidth' },
      { group: '定位与尺寸', label: '宽度', key: 'width' },
      { group: '文字', label: '字号', key: 'fontSize' },
      { group: '文字', label: '字体', key: 'fontFamily' },
    ]
    for (const query of ['FONT-size', '字体大小', '字号', 'font size']) {
      expect(searchProperties(items, query)[0].key).toBe('fontSize')
    }
    expect(searchProperties(items, '宽度').map((item) => item.key)).toEqual(['width', 'maxWidth'])
    expect(searchProperties(items, '文字')).toEqual(items.slice(2))
    expect(searchProperties(items, 'zzzz')).toEqual([])
    expect(searchProperties(items, ' ')).toEqual(items)
  })

  it('只索引当前生效的细节', () => {
    expect(detailItems('效果', 'blend', {}).some((item) => item.key === 'maskAngle')).toBe(false)
    expect(detailItems('效果', 'blend', { mask: 'linear' }).some((item) => item.key === 'maskAngle')).toBe(true)
  })

  it('展开折叠分组、聚焦数值与颜色输入，不触发写入；改选后旧属性消失', async () => {
    const node = makeNode('heading')
    const page = { id: 'p', name: '页面', nodes: [node] }
    const view = mount(InspectorPanel, {
      attachTo: document.body,
      props: { node, page, pages: [page], variables: [], device: 'desktop', assets: {} },
    })
    const search = () => view.getComponent(InspectorSearch)
    const items = (): InspectorItem[] => search().props('items')()
    const jump = async (key: string, label: string) => {
      search().vm.$emit('locate', items().find((item) => item.key === key))
      await nextTick()
      await nextTick()
      expect(document.activeElement).toBe(view.get('input[aria-label="' + label + '"]').element)
    }
    await view.get('button[aria-label="文字"]').trigger('click')
    await jump('fontSize', '字号')
    await jump('letterSpacing', '字距')
    await jump('background', '背景色十六进制值')
    await view.setProps({ node: makeNode('section') })
    expect(items().some((item) => item.key === 'fontSize')).toBe(false)
    await view.get('button[aria-label="内边距联动"]').trigger('click')
    await jump('padding', '上内边距')
    expect(view.emitted('patch')).toBeUndefined()
  })
})
