// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NTree } from 'naive-ui'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { makeNode, validateDesign } from './engine'
import LayerPanel from './LayerPanel.vue'
import type { DesignPage, WidgetConfig, WidgetKind } from './model'
import WidgetBlock from './WidgetBlock.vue'
import WidgetEditor from './WidgetEditor.vue'
import { makeWidget, widgetLabels } from './widgets'

// happy-dom 没有布局引擎。为虚拟树补上首次测量，仍由真实的 NTree 渲染和处理事件。
vi.hoisted(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class extends ResizeObserver {
      constructor(private notify: ResizeObserverCallback) {
        super(notify)
      }
      observe(target: Element) {
        const contentRect = new DOMRect(0, 0, 240, 320)
        this.notify([{ target, contentRect } as ResizeObserverEntry], this)
      }
    },
  )
})
afterAll(() => vi.unstubAllGlobals())
enableAutoUnmount(afterEach)
const kinds = ['tabs', 'accordion', 'carousel', 'table', 'chart'] as const
const upload = 'upload-' + crypto.randomUUID()
const assets = {
  [upload]: 'data:image/webp;base64,YQ==',
  remote: 'https://example.org/image.webp',
  invalid: 'data:image/svg+xml;base64,YQ==',
  'upload-bad': 'data:image/webp;base64,YQ==',
}
function sample(kind: WidgetKind): WidgetConfig {
  return {
    kind,
    items: [
      { label: '第一项', value: '10' },
      { label: '第二项', value: '20' },
    ],
  }
}

function preview(config: WidgetConfig) {
  return mount(WidgetBlock, { attachTo: document.body, props: { config, preview: true, assets } })
}

describe('组件工厂与作品预览', () => {
  it.each(kinds)('%s 创建独立、完整且兼容两个版本的节点', (kind) => {
    const node = makeWidget(kind)
    const other = makeWidget(kind)
    expect(node.kind).toBe('widget')
    expect(node.widget?.kind).toBe(kind)
    expect(node.text.trim()).not.toBe('')
    expect(node.id).not.toBe(other.id)
    expect(node.widget?.items[0]).not.toBe(other.widget?.items[0])
    for (const schemaVersion of [1, 2]) {
      validateDesign({ schemaVersion, pages: [{ id: 'p', name: '页面', nodes: [node, other] }] })
    }
  })

  it('页签关联面板，左右循环并支持首尾键，退出预览清空状态', async () => {
    const config = sample('tabs')
    const a = preview(config)
    const b = preview(config)
    const [first, second] = a.findAll('[role="tab"]')
    const panels = a.findAll('[role="tabpanel"]')
    expect(first.attributes('id')).not.toBe(b.get('[role="tab"]').attributes('id'))
    expect(second.attributes('aria-controls')).toBe(panels[1].attributes('id'))
    expect(panels[1].attributes('aria-labelledby')).toBe(second.attributes('id'))
    await first.trigger('keydown', { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(second.element)
    expect(first.attributes('tabindex')).toBe('-1')
    expect(panels[1].isVisible()).toBe(true)
    expect(panels[0].isVisible()).toBe(false)
    await second.trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(first.element)
    await first.trigger('keydown', { key: 'End' })
    expect(second.attributes('aria-selected')).toBe('true')
    expect(b.get('[role="tab"]').attributes('aria-selected')).toBe('true')
    await a.setProps({ preview: false })
    expect(a.get('.widget-block').attributes('inert')).toBeDefined()
    await second.trigger('click')
    expect(first.attributes('aria-selected')).toBe('true')
  })

  it('问答方向键仅移焦，可单项展开或全部收起', async () => {
    const wrapper = preview(sample('accordion'))
    const [a, b] = wrapper.findAll('button')
    await a.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(b.element)
    expect(a.attributes('aria-expanded')).toBe('true')
    await b.trigger('click')
    expect(a.attributes('aria-expanded')).toBe('false')
    expect(b.attributes('aria-expanded')).toBe('true')
    const panel = wrapper.findAll('[role="region"]')[1]
    expect(b.attributes('aria-controls')).toBe(panel.attributes('id'))
    expect(panel.text()).toBe('20')
    expect(panel.isVisible()).toBe(true)
    await b.trigger('click')
    expect(wrapper.findAll('[aria-expanded="true"]')).toHaveLength(0)
  })

  it('轮播循环、拒绝外链和非法资源、加载失败回退，单图无翻页', async () => {
    const config = sample('carousel')
    config.items[0].asset = upload
    config.items[1].asset = 'remote'
    const wrapper = preview(config)
    const prev = wrapper.get('[aria-label="上一张"]')
    const next = wrapper.get('[aria-label="下一张"]')
    expect(wrapper.get('img').attributes('src')).toBe(assets[upload])
    expect(wrapper.get('img').attributes('alt')).toBe('第一项')
    await wrapper.get('img').trigger('error')
    expect(wrapper.text()).toContain('图片加载失败')
    await prev.trigger('click')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('[aria-live]').text()).toContain('第二项')
    await next.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get('img').attributes('src')).toBe(assets[upload])
    for (const asset of ['invalid', 'upload-bad', 'missing', 'constructor']) {
      await wrapper.setProps({ config: { kind: 'carousel', items: [{ label: '缺图', value: '', asset }] } })
      expect(wrapper.find('img').exists()).toBe(false)
      expect(wrapper.find('button').exists()).toBe(false)
    }
  })

  it('表格使用行列标题和纯文本，图表保留原数值且全零时宽度为零', async () => {
    const table = sample('table')
    table.items[0].value = '<b>文本</b>'
    const wrapper = preview(table)
    expect(wrapper.findAll('th[scope="col"]')).toHaveLength(2)
    expect(wrapper.findAll('th[scope="row"]').map((row) => row.text())).toEqual(['第一项', '第二项'])
    expect(wrapper.get('td').text()).toBe('<b>文本</b>')
    expect(wrapper.find('b').exists()).toBe(false)
    await wrapper.setProps({ config: sample('chart') })
    const widths = () => wrapper.findAll<HTMLElement>('.widget-bar').map((bar) => bar.element.style.width)
    expect(widths()).toEqual(['50%', '100%'])
    await wrapper.setProps({ config: { kind: 'chart', items: [{ label: '零', value: '000' }] } })
    expect(widths()).toEqual(['0%'])
    expect(wrapper.get('li').text()).toContain('000')
  })
})

function editor(config: WidgetConfig) {
  const wrapper = mount(WidgetEditor, { attachTo: document.body, props: { config, assets } })
  const changes = () => wrapper.emitted<[WidgetConfig]>('change')?.map(([next]) => next) ?? []
  const button = (label: string) => wrapper.get<HTMLButtonElement>('button[aria-label="' + label + '"]')
  const add = () => wrapper.findAll('button').find((item) => item.text() === '添加项目')!
  return { wrapper, changes, button, add }
}

describe('组件属性', () => {
  it('按码点计数，拒绝空白标题和超限，草稿可取消，允许清空内容', async () => {
    const config = sample('tabs')
    const { wrapper, changes } = editor(config)
    const label = wrapper.get('input')
    const value = wrapper.get('textarea')
    await label.setValue(' 　')
    expect(label.attributes('aria-describedby')).toBe(wrapper.get('[role="alert"]').attributes('id'))
    await label.trigger('blur')
    await label.setValue('𠮷'.repeat(61))
    await label.trigger('blur')
    await value.setValue('𠮷'.repeat(501))
    await value.trigger('blur')
    await label.setValue('草稿')
    await label.trigger('keydown', { key: 'Enter', isComposing: true })
    await label.trigger('keydown', { key: 'Escape' })
    expect(label.element.value).toBe('第一项')
    expect(changes()).toEqual([])
    await label.setValue('𠮷'.repeat(60))
    await label.trigger('keydown', { key: 'Enter' })
    expect(changes()[0].items[0].label).toBe('𠮷'.repeat(60))
    await wrapper.setProps({ config: changes()[0] })
    await value.setValue('𠮷'.repeat(500))
    await value.trigger('keydown', { key: 'Enter' })
    await value.trigger('keydown', { key: 's', ctrlKey: true })
    await value.trigger('blur')
    expect(changes()).toHaveLength(2)
    expect(changes()[1].items[0].value).toBe('𠮷'.repeat(500))
    await wrapper.setProps({ config: changes()[1] })
    await value.setValue('')
    await value.trigger('blur')
    expect(changes()[2].items[0].value).toBe('')
    expect(config).toEqual(sample('tabs'))
  })

  it('图表仅提交一至七位数字字符串，撤销后不提交旧草稿', async () => {
    const config = sample('chart')
    const { wrapper, changes } = editor(config)
    const value = wrapper.get('input[inputmode="numeric"]')
    for (const invalid of ['', ' 3', '１２', '3.5', '-1', '1e2', '12345678']) {
      await value.setValue(invalid)
      await value.trigger('blur')
    }
    expect(changes()).toEqual([])
    await value.setValue('0000000')
    await value.trigger('blur')
    expect(changes()[0].items[0].value).toBe('0000000')
    await wrapper.setProps({ config: changes()[0] })
    await value.setValue('32')
    await wrapper.setProps({ config })
    await value.trigger('blur')
    expect(changes()).toHaveLength(1)
  })

  it('选择器只提供本地有效素材，保存和移除的是引用键', async () => {
    const { wrapper, changes, button } = editor(sample('carousel'))
    await button('选择轮播图片 1').trigger('click')
    expect(wrapper.findAll('img')).toHaveLength(1)
    await button(upload).trigger('click')
    expect(changes()[0].items[0].asset).toBe(upload)
    await wrapper.setProps({ config: changes()[0] })
    await button('移除轮播图片 1').trigger('click')
    expect(changes()[1]).toEqual(sample('carousel'))
  })

  it('可移动、取消和确认删除，至少一项、最多十二项，新图表项有合法初值', async () => {
    const config = sample('chart')
    const { wrapper, changes, button, add } = editor(config)
    expect(button('上移第 1 项').element.disabled).toBe(true)
    await button('下移第 1 项').trigger('click')
    expect(changes()[0].items).toEqual([...config.items].reverse())
    await wrapper.setProps({ config: changes()[0] })
    await button('删除第 1 项').trigger('click')
    await wrapper.trigger('keydown', { key: 'Escape' })
    expect(changes()).toHaveLength(1)
    await button('删除第 1 项').trigger('click')
    await wrapper
      .findAll('button')
      .find((item) => item.text() === '确认删除')!
      .trigger('click')
    await wrapper.setProps({ config: changes()[1] })
    expect(button('删除第 1 项').element.disabled).toBe(true)
    for (let i = 1; i < 12; i++) {
      await add().trigger('click')
      const next = changes().at(-1)!
      expect(next.items[i].value).toBe('0')
      await wrapper.setProps({ config: next })
    }
    expect(add().attributes('disabled')).toBeDefined()
    expect(config).toEqual(sample('chart'))
  })
})

describe('组件入口与图层', () => {
  function layers(page: DesignPage, selectedId: string | null = null, multiple?: string[]) {
    return mount(LayerPanel, { attachTo: document.body, props: { page, pages: [page], selectedId, multiple } })
  }

  it('五个入口仅发出 widget，保留原组件和预设事件', async () => {
    const wrapper = layers({ id: 'a', name: '页面', nodes: [] })
    for (const kind of kinds) {
      await wrapper.get('[aria-label="添加' + widgetLabels[kind] + '"]').trigger('click')
    }
    await wrapper.get('[aria-label="添加标题"]').trigger('click')
    await wrapper.get('[aria-label="插入封面"]').trigger('click')
    expect(wrapper.emitted('widget')).toEqual(kinds.map((kind) => [kind]))
    expect(wrapper.emitted('insert')).toEqual([['heading']])
    expect(wrapper.emitted('block')).toEqual([['hero']])
  })

  it('锁定区块及其子层不能作为默认插入位置，不影响顶层预设和锁定叶子的同级插入', async () => {
    const parent = { ...makeNode('section'), locked: true }
    const child = makeNode('text')
    const leaf = { ...makeNode('heading'), locked: true }
    parent.children.push(child)
    const wrapper = layers({ id: 'a', name: '页面', nodes: [parent, leaf] }, parent.id)
    for (const selectedId of [parent.id, child.id, leaf.id]) {
      await wrapper.setProps({ selectedId })
      await wrapper.get('input[value="add"]').setValue(true)
      for (const label of ['添加选项卡', '添加标题']) {
        expect(wrapper.get<HTMLButtonElement>('button[aria-label="' + label + '"]').element.disabled).toBe(
          selectedId !== leaf.id,
        )
      }
      expect(wrapper.get<HTMLButtonElement>('button[aria-label="插入封面"]').element.disabled).toBe(false)
    }
  })

  it('显示自定义名称、隐藏及继承锁，传递鼠标和键盘的多选意图', async () => {
    const parent = { ...makeNode('section'), locked: true, hidden: true }
    const child = { ...makeWidget('chart'), name: '到访统计' }
    const other = makeNode('text')
    parent.children.push(child)
    const wrapper = layers({ id: 'a', name: '页面', nodes: [parent, other] }, parent.id, [parent.id, other.id])
    await nextTick()
    const tree = wrapper.getComponent(NTree)
    expect(tree.props('selectedKeys')).toEqual([parent.id, other.id])
    const rows = wrapper.findAll('[role="treeitem"]')
    expect(rows[0].attributes('aria-label')).toContain('（初始隐藏）（已锁定）')
    expect(rows[1].attributes('aria-label')).toBe('条形图：到访统计（祖先已锁定）')
    expect(rows[2].attributes('aria-selected')).toBe('true')
    await rows[2].trigger('click', { shiftKey: true })
    await rows[0].trigger('click', { metaKey: true })
    await rows[1].trigger('click')
    expect(wrapper.get('[role="tree"]').attributes('aria-multiselectable')).toBe('true')
    await tree.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(wrapper.emitted('select')).toEqual([
      [other.id, true],
      [parent.id, true],
      [child.id, false],
      [child.id, true],
    ])
  })
})
