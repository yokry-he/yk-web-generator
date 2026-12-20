// @vitest-environment happy-dom
import { DOMWrapper, enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import CanvasSurface from './CanvasSurface.vue'
import type { CanvasProps } from './canvasStyle'
import { kindType } from './canvasDrop'
import type { DesignNode, FlowStep } from './model'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

// 提示挂到 body，避免随作品画布等比缩小。
const body = new DOMWrapper(document.body)
const notice = () => body.get('.yk-flow-messages')

function node(kind: DesignNode['kind'], id: string, patch: Partial<DesignNode> = {}): DesignNode {
  return { id, kind, text: id, children: [], style: {}, ...patch }
}

function button(id: string, ...steps: FlowStep[]) {
  return node('button', id, { steps, href: '#' })
}

function canvas(nodes: DesignNode[], props: Partial<CanvasProps> = {}) {
  return mount(CanvasSurface, {
    attachTo: document.body,
    props: {
      page: { id: 'home', name: '首页', nodes },
      selectedId: null,
      device: 'desktop',
      assets: {},
      preview: true,
      ...props,
    },
  })
}

describe('画布流程联动', () => {
  it.each([true, false])('先显示再定位，读取实时条件并尊重减少动态：%s', async (reduce) => {
    const target = '面板 "一"'
    const wrapper = canvas([
      button(
        '查看',
        { action: 'show', target, condition: { sectionId: target, state: 'hidden' } },
        { action: 'scroll', target, condition: { sectionId: target, state: 'visible' } },
        { action: 'notice', target: '已展开' },
      ),
      node('section', target, { hidden: true, name: '详情' }),
    ])
    const panel = wrapper.get<HTMLElement>('.yk-canvas-section')
    const scroll = vi.spyOn(panel.element, 'scrollIntoView')
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    vi.spyOn(media, 'matches', 'get').mockReturnValue(reduce)
    vi.spyOn(window, 'matchMedia').mockReturnValue(media)
    const trigger = wrapper.get('button')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(trigger.attributes('aria-controls')).toBe(panel.attributes('id'))
    await trigger.trigger('click')
    await nextTick()
    expect(panel.element.style.display).not.toBe('none')
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(panel.element)
    expect(panel.attributes('aria-label')).toBe('详情')
    expect(panel.attributes('tabindex')).toBe('-1')
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: reduce ? 'instant' : 'smooth' }))
    expect(notice().text()).toBe('已展开')
    expect(wrapper.emitted('command')).toBeUndefined()
  })

  it('隐藏祖先下的子容器不定位，收起焦点所在的多层容器后回到外部开关', async () => {
    const wrapper = canvas([
      button('仅隐藏', { action: 'hide', target: 'outer' }),
      button('打开', { action: 'show', target: 'outer' }),
      node('section', 'outer', {
        children: [
          node('section', 'inner', {
            children: [
              button(
                '收起',
                { action: 'hide', target: 'outer' },
                { action: 'scroll', target: 'inner' },
                { action: 'notice', target: '已收起', condition: { sectionId: 'inner', state: 'hidden' } },
                { action: 'hide', target: 'inner' },
              ),
            ],
          }),
        ],
      }),
    ])
    const scroll = vi.spyOn(wrapper.get<HTMLElement>('[data-node-id="inner"]').element, 'scrollIntoView')
    const close = wrapper.get<HTMLButtonElement>('button[aria-label="收起"]')
    close.element.focus()
    await close.trigger('click')
    await nextTick()
    expect(scroll).not.toHaveBeenCalled()
    expect(notice().text()).toBe('已收起')
    expect(document.activeElement).toBe(wrapper.get('button[aria-label="打开"]').element)
  })

  it('实例内收起自身且没有可重新展开的开关时，焦点回到外层画布', async () => {
    const source = node('section', 'source', {
      reusable: true,
      children: [button('收起', { action: 'hide', target: 'source' })],
    })
    const wrapper = canvas([node('instance', 'copy', { sourceId: source.id })], {
      sources: new Map([[source.id, source]]),
    })
    const close = wrapper.get<HTMLButtonElement>('button')
    close.element.focus()
    await close.trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(wrapper.element)
  })

  it('跳转终止后续动作，不让待执行的滚动覆盖页面定位', async () => {
    const wrapper = canvas([
      node('section', 'panel'),
      button(
        '下一页',
        { action: 'scroll', target: 'panel' },
        { action: 'navigate', target: 'next' },
        { action: 'notice', target: '不应出现' },
        { action: 'hide', target: 'panel' },
      ),
    ])
    const panel = wrapper.get<HTMLElement>('.yk-canvas-section')
    const scroll = vi.spyOn(panel.element, 'scrollIntoView')
    await wrapper.get('button').trigger('click')
    await nextTick()
    expect(wrapper.emitted('navigate')).toEqual([['next']])
    expect(scroll).not.toHaveBeenCalled()
    expect(panel.element.style.display).not.toBe('none')
    expect(notice().text()).toBe('')
  })

  it.each([false, true])('只将本次流程的提示带到指定结果页一次，实例来源：%s', async (instance) => {
    const source = button(
      '完成',
      { action: 'notice', target: '第一条' },
      { action: 'notice', target: '第二条' },
      { action: 'navigate', target: 'result' },
      { action: 'notice', target: '已终止' },
    )
    source.reusable = true
    const trigger = instance ? node('instance', 'copy', { sourceId: source.id }) : source
    const wrapper = canvas([button('预告', { action: 'notice', target: '旧提示' }), trigger], {
      sources: new Map([[source.id, source]]),
    })
    await wrapper.get('[aria-label="预告"]').trigger('click')
    await wrapper.get('button[aria-label="完成"]').trigger('click')
    expect(wrapper.emitted('navigate')).toEqual([['result']])
    const result = { id: 'result', name: '结果', nodes: [node('text', '结果文案')] }
    await wrapper.setProps({ page: result })
    expect(notice().text()).toBe('第一条\n第二条')
    await wrapper.setProps({ page: { id: 'other', name: '其他', nodes: [] } })
    expect(notice().text()).toBe('')
    await wrapper.setProps({ page: result })
    expect(notice().text()).toBe('')
  })

  it('手动切到其他页面、普通链接跳转都不沿用旧提示', async () => {
    const wrapper = canvas([
      button('完成', { action: 'notice', target: '仅结果页' }, { action: 'navigate', target: 'result' }),
    ])
    await wrapper.get('button').trigger('click')
    await wrapper.setProps({
      page: {
        id: 'other',
        name: '其他',
        nodes: [
          button('提示', { action: 'notice', target: '旧提示' }),
          node('button', '下一页', { href: '#result' }),
        ],
      },
    })
    expect(notice().text()).toBe('')
    await wrapper.get('[aria-label="提示"]').trigger('click')
    await wrapper.get('[aria-label="下一页"]').trigger('click')
    await wrapper.setProps({ page: { id: 'result', name: '结果', nodes: [] } })
    expect(notice().text()).toBe('')
  })

  it('嵌套画布保留单根 class，编辑时不绑定预览悬停或点击，预览时恢复', async () => {
    const source = node('section', 'source', {
      reusable: true,
      style: { hover: 'grow' },
      children: [node('button', '内部', { style: { hover: 'lift' }, href: '#next' })],
    })
    const wrapper = canvas([node('instance', 'copy', { sourceId: source.id })], {
      sources: new Map([[source.id, source]]),
      preview: false,
    })
    const scope = () => wrapper.get('.yk-instance-surface.yk-canvas-surface')
    expect(scope().find('[data-hover]').exists()).toBe(false)
    expect(scope().find('.yk-canvas-link').exists()).toBe(false)
    await wrapper.setProps({ preview: true })
    expect(scope().get('.yk-canvas-section').attributes('data-hover')).toBe('grow')
    expect(scope().get('.yk-canvas-button').attributes('data-hover')).toBe('lift')
    await scope().get('button').trigger('click')
    expect(wrapper.emitted('navigate')).toEqual([['next']])
    await wrapper.setProps({ preview: false })
    expect(scope().find('[data-hover]').exists()).toBe(false)
  })

  it('提示为纯文本，重复触发可重新播报，关闭返回焦点，切页和退出重置', async () => {
    const nodes = [
      button(
        '试用',
        { action: 'toggle', target: 'detail' },
        { action: 'notice', target: '<b>第一条</b>' },
        { action: 'notice', target: '第二条' },
      ),
      node('section', 'detail', { hidden: true }),
    ]
    const wrapper = canvas(nodes, { preview: false, device: 'mobile' })
    expect(wrapper.find('button').exists()).toBe(false)
    await wrapper.setProps({ preview: true })
    const trigger = () => wrapper.get<HTMLButtonElement>('button[aria-label="试用"]')
    trigger().element.focus()
    await trigger().trigger('click')
    const status = notice()
    expect(status.attributes('role')).toBe('status')
    expect(status.attributes('aria-live')).toBe('polite')
    expect(status.text()).toBe('<b>第一条</b>\n第二条')
    expect(status.find('b').exists()).toBe(false)
    const first = status.element.firstElementChild
    await trigger().trigger('click')
    expect(status.element.firstElementChild).not.toBe(first)
    expect(document.activeElement).toBe(trigger().element)
    const close = body.get<HTMLButtonElement>('[aria-label="关闭提示"]')
    close.element.focus()
    await close.trigger('keydown', { key: 'Escape' })
    expect(status.text()).toBe('')
    expect(document.activeElement).toBe(trigger().element)
    for (const reset of [{ preview: false }, { page: { id: 'next', name: '下页', nodes: [] } }]) {
      await trigger().trigger('click')
      expect(trigger().attributes('aria-expanded')).toBe('true')
      await wrapper.setProps(reset)
      await wrapper.setProps({ preview: true, page: { id: 'home', name: '首页', nodes } })
      expect(trigger().attributes('aria-expanded')).toBe('false')
      expect(notice().text()).toBe('')
    }
  })

  it('表单只在校验成功后触发，重复提交不重跑，收起表单后焦点不留在结果区', async () => {
    const form = node('form', 'contact', {
      form: {
        fields: [{ id: 'name', label: '姓名', kind: 'text', required: true }],
        submit: '提交',
        success: '谢谢',
      },
      steps: [
        { action: 'hide', target: 'panel' },
        { action: 'notice', target: '已提交', condition: { sectionId: 'panel', state: 'hidden' } },
        { action: 'navigate', target: 'done' },
      ],
    })
    const wrapper = canvas([
      node('button', '展开', { steps: [], toggleTarget: 'panel' }),
      node('section', 'panel', { children: [form] }),
    ])
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toBe('此项为必填项')
    expect(wrapper.emitted('navigate')).toBeUndefined()
    expect(notice().text()).toBe('')
    await wrapper.get('input').setValue('小林')
    const fields = wrapper.get('form')
    await Promise.all([fields.trigger('submit'), fields.trigger('submit')])
    await nextTick()
    await nextTick()
    expect(wrapper.emitted('navigate')).toEqual([['done']])
    expect(wrapper.get<HTMLElement>('.yk-canvas-section').element.style.display).toBe('none')
    expect(notice().text()).toBe('已提交')
    expect(document.activeElement).toBe(wrapper.get('button[aria-label="展开"]').element)
    expect(wrapper.text()).not.toContain('小林')
    await wrapper.setProps({ page: { id: 'done', name: '结果', nodes: [node('text', '结果内容')] } })
    expect(notice().text()).toBe('已提交')
    await wrapper.setProps({ preview: false })
    expect(body.find('.yk-flow-messages').exists()).toBe(false)
  })

  it('同源实例只共用提示出口，独立定位和切换，布局宽度只应用在外层', async () => {
    const source = node('section', 'source', {
      reusable: true,
      style: { width: 75 },
      mobile: { width: 50 },
      children: [
        button('切换', { action: 'toggle', target: 'inner' }, { action: 'scroll', target: 'inner' }),
        node('section', 'inner', { hidden: true }),
        button('提示', { action: 'notice', target: '来自实例' }),
      ],
    })
    const wrapper = canvas(
      ['a', 'b'].map((id) => node('instance', id, { sourceId: 'source' })),
      { sources: new Map([[source.id, source]]), device: 'mobile' },
    )
    const [a, b] = wrapper.findAll<HTMLElement>('.yk-canvas-instance')
    expect(a.element.style.width).toBe('50%')
    expect(a.get<HTMLElement>('.yk-canvas-section').element.style.width).toBe('')
    await b.get('button').trigger('click')
    await nextTick()
    expect(a.get('button').attributes('aria-expanded')).toBe('false')
    expect(b.get('button').attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(b.get('[data-node-id="inner"]').element)
    await a.get('[aria-label="提示"]').trigger('click')
    expect(body.findAll('.yk-flow-messages')).toHaveLength(1)
    expect(notice().text()).toBe('来自实例')
  })

  it('直接拖入实例类型不创建节点，普通组件仍可拖入', async () => {
    const wrapper = canvas([], { preview: false })
    vi.spyOn(wrapper.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 300))
    for (const kind of ['instance', 'text']) {
      const dataTransfer = new DataTransfer()
      dataTransfer.setData(kindType, kind)
      await wrapper.trigger('drop', { dataTransfer, clientX: 10, clientY: 10 })
    }
    expect(wrapper.emitted('insert')).toEqual([['text', { parentId: null, index: 0 }]])
  })
})
