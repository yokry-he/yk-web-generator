// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import CanvasSurface from './CanvasSurface.vue'
import { assetUrl, type CanvasProps } from './canvasStyle'
import { interactions } from './interaction'
import type { DesignNode, NodeKind } from './model'

enableAutoUnmount(afterEach)

function node(kind: NodeKind, id: string, patch: Partial<DesignNode> = {}): DesignNode {
  return { id, kind, text: id, style: {}, children: [], ...patch }
}

function canvas(nodes: DesignNode[], props: Partial<CanvasProps> = {}) {
  return mount(CanvasSurface, {
    attachTo: document.body,
    props: {
      page: { id: 'home', name: '首页', nodes },
      selectedId: null,
      device: 'desktop',
      assets: {},
      preview: false,
      ...props,
    },
  })
}

describe('画布预览', () => {
  it('相同上传图可以重复使用，替换素材源不会误用校验缓存', () => {
    const id = 'upload-' + crypto.randomUUID()
    const src = 'data:image/webp;base64,YQ=='
    const assets = { [id]: src }
    expect(assetUrl(assets, id)).toBe(src)
    expect(assetUrl(assets, id)).toBe(src)
    assets[id] = 'https://example.org/image.webp'
    expect(assetUrl(assets, id)).toBeUndefined()
    assets[id] = 'data:image/webp;base64,YR=='
    expect(assetUrl(assets, id)).toBeUndefined()
  })
  it('手机和平板只继承桌面，预览启用当前断点的悬停效果', async () => {
    const item = node('button', '详情', {
      href: '#next',
      style: { background: '#123456', fontSize: 24, opacity: 100, hover: 'grow' },
      tablet: { position: 'absolute', x: 25, y: 42, opacity: 70, gradientEnd: '#654321', hover: 'lift' },
      mobile: { fontSize: 16, hover: 'none' },
    })
    const wrapper = canvas([item], { device: 'tablet' })
    const el = wrapper.get<HTMLElement>('.yk-canvas-node').element
    expect(el.style.left).toBe('25%')
    expect(el.style.top).toBe('42px')
    expect(el.style.fontSize).toBe('24px')
    expect(el.style.opacity).toBe('0.7')
    expect(el.dataset.hover).toBeUndefined()
    await wrapper.setProps({ preview: true })
    expect(el.dataset.hover).toBe('lift')
    await wrapper.setProps({ device: 'mobile' })
    expect(el.style.left).toBe('')
    expect(el.style.fontSize).toBe('16px')
    expect(el.style.opacity).toBe('1')
    expect(el.dataset.hover).toBeUndefined()
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('navigate')).toEqual([['next']])
  })
  it('交互只允许具体动作，开关目标缺失时不能触发旧外链', () => {
    const item = node('button', '详情', { href: 'https://example.com', toggleTarget: 'missing' })
    expect(interactions(item, {})).toEqual([{ trigger: 'click', action: 'toggle', sectionId: 'missing' }])
    for (const href of ['javascript:alert(1)', '//other', '#', '', 'data:text/html,x']) {
      expect(interactions({ ...item, href, toggleTarget: '' }, {})).toEqual([])
    }
  })
  it('祖先锁定的后代可被选择，不能直接编辑或拖动，预览仍可访问', async () => {
    const wrapper = canvas([
      node('section', '容器', { locked: true, children: [node('button', '报价', { href: '#quote' })] }),
    ])
    const child = wrapper.get('.yk-canvas-button')
    expect(child.attributes('draggable')).toBe('false')
    await child.trigger('dblclick')
    expect(wrapper.find('.yk-canvas-input').exists()).toBe(false)
    await child.trigger('click', { shiftKey: true })
    expect(wrapper.emitted('select')).toEqual([['报价', true]])
    await child.trigger('contextmenu')
    expect(wrapper.emitted('context')?.[0][0]).toBe('报价')
    await wrapper.setProps({ preview: true })
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('navigate')).toEqual([['quote']])
  })
  it('编辑态展示隐藏容器，预览开关优先于链接，多处开关同步，切页或退出即重置', async () => {
    const id = '详情 "1"'
    const nodes = [
      node('button', '更多', { toggleTarget: id, href: '#next' }),
      node('section', '外层', {
        children: [
          node('button', '详情', { toggleTarget: id, href: 'https://example.com' }),
          node('section', id, { hidden: true, style: { columns: 2 }, mobile: { columns: 0 } }),
        ],
      }),
    ]
    const wrapper = canvas(nodes)
    const details = () => wrapper.get<HTMLElement>('.yk-canvas-section .yk-canvas-section')
    const button = () => wrapper.get('button')
    expect(details().element.style.display).toBe('grid')
    expect(wrapper.find('.yk-canvas-link').exists()).toBe(false)
    await wrapper.setProps({ preview: true })
    expect(details().element.style.display).toBe('none')
    expect(button().attributes('aria-controls')).toBe(details().attributes('id'))
    expect(button().attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('a').exists()).toBe(false)
    await button().trigger('click')
    expect(details().element.style.display).toBe('grid')
    const other = wrapper.get('.yk-canvas-section button')
    expect(other.attributes('aria-expanded')).toBe('true')
    await other.trigger('click')
    await wrapper.setProps({ device: 'mobile' })
    expect(details().element.style.display).toBe('none')
    await button().trigger('click')
    expect(details().element.style.display).toBe('')
    await wrapper.setProps({ preview: false })
    await wrapper.setProps({ preview: true })
    expect(details().element.style.display).toBe('none')
    await button().trigger('click')
    await wrapper.setProps({ page: { id: 'other', name: '其他', nodes: [] } })
    await wrapper.setProps({ page: { id: 'home', name: '首页', nodes } })
    expect(details().element.style.display).toBe('none')
    expect(wrapper.emitted('navigate')).toBeUndefined()
    expect(wrapper.emitted('command')).toBeUndefined()
  })

  it.each([true, false])('收起自身所在区块时焦点回到外部开关或画布：外部开关 %s', async (external) => {
    const close = node('button', '收起', { toggleTarget: 'panel' })
    const nodes = [node('section', 'panel', { children: [close] })]
    if (external) nodes.push(node('button', '打开', { toggleTarget: 'panel' }))
    const wrapper = canvas(nodes, { preview: true })
    const button = wrapper.get<HTMLButtonElement>('button')
    button.element.focus()
    await button.trigger('click')
    await nextTick()
    expect(button.attributes('aria-expanded')).toBe('false')
    const destination = external ? wrapper.get('button[aria-label="打开"]').element : wrapper.element
    expect(document.activeElement).toBe(destination)
  })

  it('空开关保留正常跳转，失效开关、无效协议和占位符不创建可交互链接', async () => {
    const wrapper = canvas(
      [
        node('button', '站内', { href: '#next', toggleTarget: '' }),
        node('button', '站外', { href: 'https://example.com' }),
        node('button', '错误类型', { toggleTarget: '站内', href: '#next' }),
        node('button', '错误目标', { toggleTarget: 'missing', href: '/test' }),
        node('button', '占位', { href: '#' }),
        node('button', '非法', { href: 'javascript:void(0)' }),
      ],
      { preview: true },
    )
    expect(wrapper.findAll('.yk-canvas-link')).toHaveLength(2)
    expect(wrapper.get('a').attributes('rel')).toBe('noopener noreferrer')
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('navigate')).toEqual([['next']])
  })
})

describe('文案和素材', () => {
  it('画布显示纯文本变量，双击和 F2 编辑原始表达式，取消不写入，提交保留绑定', async () => {
    const title = node('heading', 'title', { text: '{{Title}}' })
    const wrapper = canvas([title], { variables: [{ key: 'Title', value: '<b>标题</b>' }] })
    const layer = wrapper.get('.yk-canvas-heading')
    expect(layer.text()).toBe('<b>标题</b>')
    expect(layer.find('b').exists()).toBe(false)
    await layer.trigger('dblclick')
    expect(layer.get('[role="textbox"]').text()).toBe('{{Title}}')
    await layer.get('[role="textbox"]').trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(document.activeElement).toBe(layer.element)
    expect(wrapper.emitted('command')).toBeUndefined()
    await layer.trigger('keydown', { key: 'F2' })
    const editor = layer.get<HTMLElement>('[role="textbox"]')
    editor.element.innerText = '你好，{{Title}}'
    await editor.trigger('keydown', { key: 'Enter' })
    await nextTick()
    expect(document.activeElement).toBe(layer.element)
    expect(wrapper.emitted('command')).toEqual([
      [{ type: 'patch', id: 'title', patch: { text: '你好，{{Title}}' } }],
    ])
  })

  it('图片和按钮的可访问名称使用解析后的文本，失效图片回退，不解析外部素材', async () => {
    const img = node('image', 'photo', { asset: 'local', text: '{{name}}' })
    const button = node('button', 'more', { href: '#next', text: '打开{{name}}' })
    const wrapper = canvas([img, button], {
      assets: { local: '/image.webp' },
      variables: [{ key: 'name', value: '作品' }],
    })
    expect(wrapper.get('img').attributes('alt')).toBe('作品')
    await wrapper.get('.yk-canvas-image').trigger('dblclick')
    expect(wrapper.get('.yk-canvas-input').text()).toBe('{{name}}')
    await wrapper.get('.yk-canvas-input').trigger('keydown', { key: 'Escape' })
    await wrapper.setProps({ preview: true, variables: [{ key: 'name', value: '相册' }] })
    expect(wrapper.get('button').attributes('aria-label')).toBe('打开相册')
    expect(wrapper.get('img').attributes('alt')).toBe('相册')
    await wrapper.get('img').trigger('error')
    expect(wrapper.get('[role="img"]').attributes('aria-label')).toBe('相册')
    for (const url of ['https://example.com/evil.png', 'data:image/svg+xml;base64,AA==', 'javascript:foo']) {
      expect(assetUrl({ local: url }, 'local')).toBeUndefined()
    }
  })
})

describe('组件与设备', () => {
  it('编辑态只选择图层，预览可填写，退出后重建表单和预约', async () => {
    const form = node('form', 'contact', {
      text: '联系{{brand}}',
      form: {
        fields: [{ id: 'a', kind: 'text', label: '称呼', required: true }],
        submit: '提交',
        success: '已收到',
      },
    })
    const wrapper = canvas([form, node('booking', 'reserve'), node('divider', 'rule')], {
      variables: [{ key: 'brand', value: '我们' }],
    })
    expect(wrapper.get('.yk-canvas-form .yk-canvas-copy').text()).toBe('联系我们')
    expect(wrapper.findAll('.yk-canvas-embed[inert]')).toHaveLength(2)
    expect(wrapper.findAll('.yk-canvas-node[draggable="true"]')).toHaveLength(3)
    await wrapper.get('.yk-canvas-form').trigger('click')
    await wrapper.get('.yk-canvas-booking').trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('select')).toEqual([['contact'], ['reserve']])
    await wrapper.setProps({ preview: true, device: 'mobile' })
    expect(wrapper.get('.yk-canvas-form [role="heading"]').text()).toBe('联系我们')
    expect(wrapper.find('.yk-canvas-embed[inert]').exists()).toBe(false)
    expect(wrapper.find('.booking-mobile').exists()).toBe(true)
    expect(wrapper.find('.yk-canvas-divider hr').exists()).toBe(true)
    const inputs = () => wrapper.findAll<HTMLInputElement>('input[type="text"]')
    expect(inputs()).toHaveLength(2)
    for (const input of inputs()) await input.setValue('小林')
    expect(inputs().map((el) => el.element.value)).toEqual(['小林', '小林'])
    await wrapper.setProps({ preview: false })
    await wrapper.setProps({ preview: true })
    expect(inputs().map((el) => el.element.value)).toEqual(['', ''])
    expect(wrapper.emitted('command')).toBeUndefined()
  })

  it('桌面分栏等宽，移动端继承颜色并显式关闭分栏、边框和阴影', async () => {
    const wrapper = canvas([
      node('section', 'grid', {
        style: {
          direction: 'row',
          align: 'start',
          columns: 6,
          borderWidth: 12,
          borderColor: '#123456',
          shadow: 'md',
        },
        mobile: { columns: 0, borderWidth: 0, shadow: 'none' },
      }),
    ])
    const layer = wrapper.get<HTMLElement>('.yk-canvas-section')
    const { style, dataset } = layer.element
    expect(dataset.columns).toBe('6')
    expect(style.gridTemplateColumns).toBe('repeat(6, minmax(0, 1fr))')
    expect(style.alignItems).toBe('start')
    expect(style.borderStyle).toBe('solid')
    expect(style.borderWidth).toBe('12px')
    expect(style.boxShadow).toContain('px')
    const color = style.borderColor
    await wrapper.setProps({ device: 'mobile' })
    expect(dataset.columns).toBeUndefined()
    expect(dataset.flow).toBe('row')
    expect(style.gridTemplateColumns).toBe('')
    expect(style.borderWidth).toBe('0px')
    expect(style.borderColor).toBe(color)
    expect(style.boxShadow).toBe('none')
    await wrapper.setProps({ device: 'desktop' })
    expect(style.display).toBe('grid')
  })
})
