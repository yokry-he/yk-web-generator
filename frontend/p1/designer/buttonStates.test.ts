// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NRadioGroup } from 'naive-ui'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ButtonStates from './ButtonStates.vue'
import CanvasSurface from './CanvasSurface.vue'
import { statePaint } from './buttonStates'
import type { CanvasProps } from './canvasStyle'
import type { DesignNode, NodeStyle } from './model'

enableAutoUnmount(afterEach)

function button(style: NodeStyle = {}, patch: Partial<DesignNode> = {}): DesignNode {
  return { id: 'btn', kind: 'button', text: '收藏', children: [], style, ...patch }
}

function canvas(nodes: DesignNode[], props: Partial<CanvasProps> = {}) {
  return mount(CanvasSurface, {
    attachTo: document.body,
    props: {
      page: { id: 'home', name: '首页', nodes },
      selectedId: null,
      preview: true,
      assets: {},
      device: 'desktop',
      ...props,
    },
  })
}

describe('按钮状态与画布交互', () => {
  it.each(['toggle', 'selected'] as const)('无动作也能点按：%s，编辑、重进预览和切页不沿用状态', async (mode) => {
    const initial = mode === 'selected'
    const node = button({ buttonMode: mode, selectedBackground: '#214563', gradientEnd: '#abcdef' })
    const wrapper = canvas([node], { preview: false, selectedId: node.id })
    const layer = () => wrapper.get<HTMLElement>('.yk-canvas-button')
    const trigger = () => wrapper.get('button')
    expect(wrapper.find('.yk-canvas-link').exists()).toBe(false)
    expect(layer().attributes('data-button-state')).toBe(initial ? 'selected' : undefined)
    await layer().trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('select')).toEqual([['btn']])
    await wrapper.setProps({ preview: true })
    for (const change of [{ preview: false }, { page: { id: 'other', name: '新页', nodes: [node] } }]) {
      expect(trigger().attributes('aria-pressed')).toBe(String(initial))
      await trigger().trigger('click')
      expect(trigger().attributes('aria-pressed')).toBe(String(!initial))
      expect(layer().element.style.backgroundImage === 'none').toBe(!initial)
      await wrapper.setProps({ device: 'mobile' })
      expect(trigger().attributes('aria-pressed')).toBe(String(!initial))
      await wrapper.setProps(change)
      await wrapper.setProps({ preview: true })
      expect(trigger().attributes('aria-pressed')).toBe(String(initial))
    }
    expect(wrapper.emitted('command')).toBeUndefined()
  })

  it('外链保持安全属性，切换外链响应空格；未配置的普通按钮不增加角色或动作', async () => {
    const href = 'https://example.org/'
    const wrapper = canvas([
      button({}, { href }),
      button({ buttonMode: 'toggle' }, { id: 'other', href }),
      button({}, { id: 'empty', href: '#' }),
    ])
    const [normal, toggle] = wrapper.findAll<HTMLAnchorElement>('a')
    expect(wrapper.findAll('.yk-canvas-link')).toHaveLength(2)
    expect(normal.attributes('role')).toBeUndefined()
    expect(normal.attributes('aria-pressed')).toBeUndefined()
    expect(toggle.attributes('href')).toBe(href)
    expect(toggle.attributes('rel')).toBe('noopener noreferrer')
    expect(toggle.attributes('role')).toBe('button')
    toggle.element.addEventListener('click', (event) => event.preventDefault())
    await toggle.trigger('keydown', { key: ' ' })
    expect(toggle.attributes('aria-pressed')).toBe('false')
    await toggle.trigger('keyup', { key: ' ' })
    expect(toggle.attributes('aria-pressed')).toBe('true')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-pressed')).toBe('false')
    expect(wrapper.emitted('navigate')).toBeUndefined()
  })

  it('显隐开关和编排各执行一次，展开与选中独立；冲突配置不回退到外链', async () => {
    const wrapper = canvas([
      button({ buttonMode: 'selected' }, { toggleTarget: 'panel', href: '#old' }),
      button({ buttonMode: 'toggle' }, { id: 'flow', steps: [{ action: 'navigate', target: 'next' }] }),
      button({ buttonMode: 'toggle' }, { id: 'bad', href: '/old', steps: [{ action: 'navigate', target: 'x' }] }),
      { id: 'panel', kind: 'section', text: '', style: {}, children: [], hidden: true },
    ])
    const [toggle, flow, bad] = wrapper.findAll('button')
    expect(wrapper.find('a').exists()).toBe(false)
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.attributes('aria-pressed')).toBe('false')
    await flow.trigger('click')
    await bad.trigger('click')
    expect(flow.attributes('aria-pressed')).toBe('true')
    expect(wrapper.emitted('navigate')).toEqual([['next']])
  })

  it('禁用不产生链接、悬停、容器控制或流程；仍可在编辑区选择和改文案', async () => {
    const style: NodeStyle = {
      buttonMode: 'disabled',
      hover: 'grow',
      hoverColor: '#ffffff',
      disabledColor: '#556677',
    }
    const wrapper = canvas([
      button(style, { href: '/out' }),
      button(style, { id: 'in', href: '#next' }),
      button(style, { id: 'flow', steps: [{ action: 'navigate', target: 'next' }] }),
      button(style, { id: 'toggle', toggleTarget: 'panel' }),
      { id: 'panel', kind: 'section', text: '', style: {}, children: [], hidden: true },
    ])
    expect(wrapper.find('a, [data-hover], [aria-controls], [aria-pressed], [data-opens]').exists()).toBe(false)
    const triggers = wrapper.findAll<HTMLButtonElement>('button:disabled')
    expect(triggers).toHaveLength(4)
    for (const item of triggers) {
      expect(item.element.tabIndex).toBe(-1)
      item.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
    await nextTick()
    expect(wrapper.emitted('navigate')).toBeUndefined()
    expect(wrapper.get<HTMLElement>('.yk-canvas-section').element.style.display).toBe('none')
    await wrapper.setProps({ preview: false })
    expect(wrapper.find('button').exists()).toBe(false)
    await wrapper.get('.yk-canvas-button').trigger('keydown', { key: 'F2' })
    expect(wrapper.find('[role="textbox"]').exists()).toBe(true)
  })

  it('同源实例的选中结果互不影响，继承断点模式，进入编辑态没有内部控件', async () => {
    const source = button({ buttonMode: 'selected' }, { reusable: true, mobile: { buttonMode: 'disabled' } })
    const instance = button({}, { id: 'copy', kind: 'instance', sourceId: source.id, customText: '实例一' })
    const wrapper = canvas([source, instance, { ...instance, id: 'copy2', style: { buttonMode: 'toggle' } }], {
      sources: new Map([[source.id, source]]),
    })
    const statuses = () => wrapper.findAll('button').map((item) => item.attributes('aria-pressed'))
    expect(statuses()).toEqual(['true', 'true', 'false'])
    await wrapper.get('.yk-canvas-instance button[aria-label="实例一"]').trigger('click')
    expect(statuses()).toEqual(['true', 'false', 'false'])
    await wrapper.setProps({ page: { ...wrapper.props('page'), id: 'other' } })
    expect(statuses()).toEqual(['true', 'true', 'false'])
    await wrapper.setProps({ device: 'mobile' })
    expect(wrapper.findAll('button:disabled')).toHaveLength(2)
    expect(statuses()).toEqual([undefined, undefined, 'false'])
    await wrapper.setProps({ preview: false })
    expect(wrapper.find('.yk-canvas-link').exists()).toBe(false)
  })
})

describe('属性栏试色', () => {
  it.each([
    ['hover', '悬停', 'hoverColor', 'hoverBackground'],
    ['selected', '选中', 'selectedColor', 'selectedBackground'],
    ['disabled', '禁用', 'disabledColor', 'disabledBackground'],
  ] as const)('%s：试色写入对应字段，只有状态背景覆盖常态渐变', async (state, label, ink, bg) => {
    const node = button({ gradientEnd: '#123456' })
    const wrapper = mount(ButtonStates, { props: { node, device: 'desktop' } })
    const sample = wrapper.get<HTMLElement>('.yk-states-sample').element
    await wrapper.get('.yk-states-options input[value="' + state + '"]').setValue()
    expect(sample.dataset.state).toBe(state)
    expect(wrapper.emitted('patch')).toBeUndefined()
    await wrapper.get('input[aria-label="' + label + '文字色十六进制值"]').setValue('#fefefe')
    const inkStyle = { ...node.style, [ink]: '#fefefe' }
    expect(wrapper.emitted('patch')?.[0]).toEqual([{ style: inkStyle }, 'btn:style:' + ink])
    await wrapper.setProps({ node: { ...node, style: inkStyle } })
    expect(sample.style.backgroundImage).toContain('linear-gradient')
    await wrapper.get('input[aria-label="' + label + '背景色十六进制值"]').setValue('#010203')
    const both = { ...inkStyle, [bg]: '#010203' }
    expect(wrapper.emitted('patch')?.[1]).toEqual([{ style: both }, 'btn:style:' + bg])
    await wrapper.setProps({ node: { ...node, style: both } })
    expect(sample.style.backgroundImage).toBe('none')
    expect(statePaint(both, state)).toMatchObject({ color: '#fefefe', backgroundColor: '#010203' })
    await wrapper.get('[aria-label="清除' + label + '背景色"]').trigger('click')
    expect(wrapper.emitted('patch')?.[2]).toEqual([{ style: inkStyle }, undefined])
  })

  it('试色独立于模式；只发送合法的当前端单字段改动，按字段合并历史', async () => {
    const node = button({ buttonMode: 'toggle', gradientEnd: '#998877' }, { tablet: { opacity: 0 } })
    const wrapper = mount(ButtonStates, { props: { node, device: 'tablet' } })
    const [mode, options] = wrapper.findAllComponents(NRadioGroup)
    expect(mode.props('value')).toBe('toggle')
    const draft = wrapper.get('input[aria-label="悬停文字色十六进制值"]')
    await draft.setValue('#123')
    options.vm.$emit('update:value', 'selected')
    await nextTick()
    const selected = wrapper.get<HTMLInputElement>('input[aria-label="选中文字色十六进制值"]')
    expect(selected.element.value).toBe('')
    expect(wrapper.emitted('patch')).toBeUndefined()
    await selected.setValue('AABBCC')
    await wrapper.get('input[aria-label="选中背景色十六进制值"]').setValue('#102030')
    expect(wrapper.emitted('patch')).toEqual([
      [{ tablet: { opacity: 0, selectedColor: '#aabbcc' } }, 'btn:tablet:selectedColor'],
      [{ tablet: { opacity: 0, selectedBackground: '#102030' } }, 'btn:tablet:selectedBackground'],
    ])
    expect(node.tablet).toEqual({ opacity: 0 })
    expect(statePaint({ disabledColor: 'invalid', disabledBackground: 'url(x)' }, 'disabled')).toEqual({})
  })

  it('实例读取源和局部覆盖，重置后焦点留在属性行，切到普通可覆盖源模式', async () => {
    const source = button({ buttonMode: 'disabled', hoverColor: '#123456' }, { reusable: true })
    const node = button(
      { radius: 0 },
      { kind: 'instance', id: 'copy', sourceId: source.id, mobile: { hoverBackground: '#aa7733', width: 80 } },
    )
    const wrapper = mount(ButtonStates, { attachTo: document.body, props: { node, source, device: 'mobile' } })
    const mode = wrapper.getComponent(NRadioGroup)
    expect(mode.props('value')).toBe('disabled')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="悬停文字色十六进制值"]').element.value).toBe('#123456')
    expect(wrapper.find('[aria-label="恢复继承：悬停文字色"]').exists()).toBe(false)
    mode.vm.$emit('update:value', 'normal')
    await wrapper.get('[aria-label="恢复继承：悬停背景色"]').trigger('click')
    expect(wrapper.emitted('patch')).toEqual([
      [{ mobile: { hoverBackground: '#aa7733', width: 80, buttonMode: 'normal' } }, undefined],
      [{ mobile: { width: 80 } }, undefined],
    ])
    expect(document.activeElement?.id).toMatch(/-hoverBackground$/)
    await wrapper.setProps({ source: undefined })
    expect(wrapper.find('[aria-label="按钮状态"]').exists()).toBe(false)
  })
})
