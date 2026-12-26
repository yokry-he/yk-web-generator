// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { makeNode } from './engine'
import { makeInstance } from './instances'
import { DesignSources } from './designSystem'
import InspectorPanel from './InspectorPanel.vue'
import InspectorSearch from './InspectorSearch.vue'
import MultiStyleValues from './MultiStyleValues.vue'
import { detailItems, searchProperties, type InspectorItem } from './inspectorSearch'
import { multiStyleCommand, multiStyleRows } from './multiStyle'

enableAutoUnmount(afterEach)

describe('上下文快捷编辑', () => {
  it('快捷区复用同一字段，支持按原分组和状态查找，换层不残留旧项', async () => {
    const node = makeNode('heading')
    node.mobile = { fontSize: 24, opacity: 0 }
    node.tokenRefs = [{ field: 'color', tokenId: 'ink' }]
    const page = { id: 'p', name: '首页', nodes: [node] }
    const panel = mount(InspectorPanel, {
      attachTo: document.body,
      props: { node, page, pages: [page], device: 'mobile', assets: {}, variables: [] },
    })
    const items = (): InspectorItem[] => panel.getComponent(InspectorSearch).props('items')()
    const keys = (query: string) => searchProperties(items(), query).map(item => item.key)
    expect(keys('文字 font-size')).toEqual(['fontSize'])
    expect(keys('文字字号')).toEqual(['fontSize'])
    expect(keys('快捷 字体大小')).toEqual(['fontSize'])
    expect(keys('令牌 文字颜色')).toEqual(['color'])
    expect(keys('覆盖')).toEqual(['fontSize', 'opacity'])
    expect(panel.findAll('input[aria-label="字号"]')).toHaveLength(1)
    await panel.get('button[aria-label="快捷编辑"]').trigger('click')
    panel.getComponent(InspectorSearch).vm.$emit('locate', items().find(item => item.key === 'fontSize'))
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(panel.get('.inspector-quick input[aria-label="字号"]').element)
    await panel.get('[aria-label="恢复继承：字号"]').trigger('click')
    expect(panel.emitted('patch')).toEqual([[{ mobile: { opacity: 0 } }, undefined]])
    const section = makeNode('section')
    section.style.columns = 3
    await panel.setProps({ node: section })
    expect(keys('字号')).toEqual([])
    expect(keys('列比例')).toEqual(['track1', 'track2', 'track3'])
    expect(panel.findAll('input[aria-label="内边距"]')).toHaveLength(1)
    expect(panel.get('.inspector-quick').text()).toContain('内边距')
    await panel.setProps({ node: makeNode('divider') })
    expect(panel.find('button[aria-label="内容"], button[aria-label="文字"], input[aria-label="字号"]').exists()).toBe(false)
  })

  it('叠加终色、终色强度和中心点只索引当前可编辑字段', () => {
    const base = { overlayColor: '#123456' }
    const linear = detailItems('外观', 'overlay', base)
    expect(searchProperties(linear, '叠加终色')[0]).toMatchObject({ key: 'overlayEnd', panel: '叠加背景' })
    expect(linear.some(item => item.key === 'overlayEndOpacity')).toBe(false)
    const radial = detailItems('外观', 'overlay', { ...base, overlayType: 'radial', overlayEnd: '#654321' })
    expect(radial.map(item => item.key)).toEqual(expect.arrayContaining(['overlayEndOpacity', 'overlayX', 'overlayY']))
    expect(radial.some(item => item.key === 'overlayAngle')).toBe(false)
    expect(detailItems('外观', 'overlay', { ...base, overlayType: 'solid' })
      .some(item => item.key === 'overlayEnd')).toBe(false)
  })
})

describe('混合值候选与批量命令', () => {
  it('未解析的令牌标识区分大小写，已知的同值覆盖优先于令牌', () => {
    const nodes = ['Brand', 'brand'].map(tokenId => {
      const node = makeNode('heading')
      node.tokenRefs = [{ field: 'color', tokenId }]
      node.mobile = { color: '#123456' }
      return node
    })
    expect(multiStyleRows(nodes, 'desktop').find(row => row.key === 'color'))
      .toMatchObject({ mixed: true, protectedCount: 2, choices: [] })
    expect(multiStyleRows(nodes, 'mobile').find(row => row.key === 'color'))
      .toMatchObject({ mixed: false, protectedCount: 2, choices: [] })
  })

  it('按频次合并相同颜色，保护令牌，采用现有值只改不同且可编辑的图层', async () => {
    const nodes = ['#ffaa00', '#FFAA00', '#111111', '#aa0011'].map(color => {
      const node = makeNode('text')
      node.style.color = color
      return node
    })
    nodes[3].tokenRefs = [{ field: 'color', tokenId: 'ink' }]
    const sources = new DesignSources([{ id: 'ink', kind: 'color', name: '墨色', value: '#ffaa00' }])
    const colors = () => multiStyleRows(nodes, 'desktop', sources).find(row => row.key === 'color')!
    const row = colors()
    expect(row.choices).toEqual([{ value: '#ffaa00', count: 2 }, { value: '#111111', count: 1 }])
    const view = mount(MultiStyleValues, { props: { row } })
    await view.get('button[aria-label="统一文字色为 #ffaa00 · 2 层"]').trigger('click')
    const value = view.emitted<[string]>('change')![0][0]
    expect(multiStyleCommand(nodes, 'desktop', 'color', value, sources)).toEqual({
      type: 'batch', commands: [{ type: 'patch', id: nodes[2].id, patch: { style: { ...nodes[2].style, color: value } } }],
    })
    nodes[2].style.color = value
    expect(colors()).toMatchObject({ mixed: false, protectedCount: 1, choices: [] })
    await view.setProps({ row: colors() })
    expect(view.find('button').exists()).toBe(false)
  })

  it('文字实例参与共同字段判断；跟随源不固化，零值、限幅和类型检查有效', () => {
    const source = makeNode('heading')
    source.reusable = true
    const instance = makeInstance(source)
    const sources = new Map([[source.id, source]])
    const nodes = [instance, source]
    const edit = (input: string | number) => multiStyleCommand(nodes, 'mobile', 'letterSpacing', input, sources)
    expect(edit(0)).toBeUndefined()
    expect(edit('-1')).toBeUndefined()
    expect(edit(-10)).toEqual({
      type: 'batch', commands: [{ type: 'patch', id: source.id, patch: { mobile: { letterSpacing: -5 } } }],
    })
    instance.mobile = { letterSpacing: 1.5 }
    expect(multiStyleRows(nodes, 'mobile', sources).find(row => row.key === 'letterSpacing')?.choices)
      .toEqual([{ value: 1.5, count: 1 }, { value: 0, count: 1 }])
    expect(multiStyleCommand([instance, makeNode('image')], 'mobile', 'letterSpacing', 1, sources)).toBeUndefined()
  })
})
