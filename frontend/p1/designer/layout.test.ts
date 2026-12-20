// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NInputNumber, NSelect } from 'naive-ui'
import { afterEach, describe, expect, it } from 'vitest'
import { makeNode } from './engine'
import FlowEditor from './FlowEditor.vue'
import InspectorLink from './InspectorLink.vue'
import InspectorPanel from './InspectorPanel.vue'
import { makeInstance } from './instances'
import type { DesignNode, Device, NodePatch } from './model'

enableAutoUnmount(afterEach)

function inspect(node: DesignNode, device: Device = 'desktop', source?: DesignNode) {
  const page = { id: 'home', name: '首页', nodes: [node] }
  const pages = [page, { id: 'other', name: '其他页', nodes: source ? [source] : [] }]
  const panel = mount(InspectorPanel, {
    attachTo: document.body,
    props: { node, source, page, pages, device, variables: [], assets: {} },
  })
  const control = (label: string) => panel.get('[aria-label="' + label + '"]')
  const number = (label: string) =>
    panel.findAllComponents(NInputNumber).find((item) => item.props('inputProps')?.['aria-label'] === label)!
  const select = (label: string) =>
    panel.findAllComponents(NSelect).find((item) => item.vm.$attrs['aria-label'] === label)!
  const last = () => panel.emitted<[NodePatch, string?]>('patch')?.at(-1)
  const apply = () => panel.setProps({ node: { ...panel.props('node'), ...last()?.[0] } })
  return { panel, control, number, select, last, apply }
}

describe('布局编辑', () => {
  it('分侧和分轴继承旧简写，切换模式不写文档，整数按字段限幅并合并连续编辑', async () => {
    const node = makeNode('section')
    const { panel, control, number, last } = inspect(node, 'tablet')
    for (const name of ['内边距联动', '间距联动']) {
      expect(control(name).attributes('aria-pressed')).toBe('true')
      await control(name).trigger('click')
      expect(control(name).attributes('aria-pressed')).toBe('false')
    }
    expect(last()).toBeUndefined()
    for (const [label, key, max, inherited] of [
      ['上内边距', 'paddingTop', 160, 24],
      ['右内边距', 'paddingRight', 160, 24],
      ['下内边距', 'paddingBottom', 160, 24],
      ['左内边距', 'paddingLeft', 160, 24],
      ['水平间距', 'columnGap', 120, 16],
      ['垂直间距', 'rowGap', 120, 16],
      ['最大宽度', 'maxWidth', 2560, null],
      ['伸展占比', 'grow', 10, 0],
      ['叠放层级', 'zIndex', 99, null],
    ] as const) {
      const input = number(label)
      expect(input.props('value')).toBe(inherited)
      expect(input.props('inputProps')?.inputmode).toBe('numeric')
      for (const value of [-1, 2.6, max + 1]) {
        input.vm.$emit('update:value', value)
        expect(last()).toEqual([
          { tablet: { [key]: Math.max(0, Math.min(max, Math.round(value))) } },
          node.id + ':tablet:' + key,
        ])
      }
      input.vm.$emit('update:value', Number.NaN)
      input.vm.$emit('update:value', Infinity)
    }
    expect(panel.emitted('patch')).toHaveLength(27)
    expect(node.tablet).toBeUndefined()
  })

  it('键盘经过旧稿的大值或小数时不产生覆盖，实际填写分项时才取整限幅', async () => {
    const node = { ...makeNode('section'), style: { gap: 170, rowGap: 0, padding: 21.5, paddingLeft: 0 } }
    const { control, last } = inspect(node, 'mobile')
    for (const label of ['水平间距', '上内边距']) {
      const input = control(label)
      await input.trigger('focus')
      await input.trigger('blur')
    }
    expect(last()).toBeUndefined()
    await control('水平间距').setValue('135')
    await control('水平间距').trigger('keydown', { key: 'Enter' })
    expect(last()?.[0]).toEqual({ mobile: { columnGap: 120 } })
  })

  it('混合值联动只写一次，覆盖桌面分项，组恢复不影响其他字段，旧简写仍可达 200', async () => {
    const node = {
      ...makeNode('section'),
      style: { padding: 180, paddingLeft: 0, gap: 24, rowGap: 12 },
      mobile: { paddingTop: 15, shadow: 'sm' } as const,
    }
    const { panel, control, number, last, apply } = inspect(node, 'mobile')
    expect(number('右内边距').props('value')).toBe(180)
    expect(number('左内边距').props('value')).toBe(0)
    await control('内边距联动').trigger('click')
    expect(number('内边距').props('placeholder')).toBe('混合')
    expect(last()).toBeUndefined()
    await control('内边距').setValue('45')
    await control('内边距').trigger('keydown', { key: 'Enter' })
    expect(last()).toEqual([
      { mobile: { padding: 45, paddingLeft: 45, shadow: 'sm' } },
      node.id + ':mobile:padding',
    ])
    expect(panel.emitted('patch')).toHaveLength(1)
    await apply()
    await control('恢复继承：内边距').trigger('click')
    expect(last()?.[0]).toEqual({ mobile: { shadow: 'sm' } })
    await apply()
    await control('间距联动').trigger('click')
    number('间距').vm.$emit('update:value', 150)
    expect(last()?.[0]).toEqual({ mobile: { gap: 120, rowGap: 120, shadow: 'sm' } })
    await panel.setProps({ device: 'desktop' })
    await control('间距联动').trigger('click')
    number('间距').vm.$emit('update:value', 200)
    expect(last()?.[0]).toEqual({ style: { padding: 180, paddingLeft: 0, gap: 200 } })
  })

  it('弹性换行支持空格关闭和恢复，网格保留分轴间距，绝对定位不展示流式子项属性', async () => {
    const node = { ...makeNode('section'), style: { wrap: true, rowGap: 4, columnGap: 16 } }
    const { panel, control, select, number, last, apply } = inspect(node, 'mobile')
    await control('自动换行').trigger('keydown', { key: ' ' })
    await control('自动换行').trigger('keyup', { key: ' ' })
    expect(last()?.[0]).toEqual({ mobile: { wrap: false } })
    await apply()
    await control('恢复继承：自动换行').trigger('click')
    expect(last()?.[0]).toEqual({ mobile: {} })
    select('自身对齐').vm.$emit('update:value', 'stretch')
    expect(last()?.[0]).toEqual({ mobile: { wrap: false, self: 'stretch' } })
    await apply()
    select('列数').vm.$emit('update:value', 3)
    await apply()
    expect(panel.find('[aria-label="自动换行"]').exists()).toBe(false)
    expect(number('水平间距').props('value')).toBe(16)
    expect(number('垂直间距').props('value')).toBe(4)
    select('定位').vm.$emit('update:value', 'absolute')
    await apply()
    expect(panel.find('[aria-label="伸展占比"], [aria-label="自身对齐"]').exists()).toBe(false)
    expect(last()?.[0].mobile).toMatchObject({ self: 'stretch', wrap: false, columns: 3 })
  })
})

describe('实例样式与交互入口', () => {
  it('实例显示容器根布局，不编辑内容；三端按源和本地优先级读取，恢复保留实例文案', async () => {
    const source: DesignNode = {
      ...makeNode('section'),
      reusable: true,
      style: { columns: 3, padding: 24, paddingLeft: 12, gap: 18, background: '#ffffff' },
      tablet: { columns: 2, paddingRight: 14, maxWidth: 600 },
      mobile: { columns: 1, paddingLeft: 6, columnGap: 8 },
    }
    const node: DesignNode = {
      ...makeInstance(source),
      customText: '本地标题',
      style: { maxWidth: 840 },
      tablet: { grow: 2, paddingLeft: 0 },
      mobile: { self: 'center' },
    }
    const before = structuredClone(source)
    const { panel, control, select, number, last, apply } = inspect(node, 'tablet', source)
    expect(panel.find('[aria-label="初始隐藏"], [aria-label="内容"], [aria-label="文字"]').exists()).toBe(false)
    expect(select('列数').props('value')).toBe(2)
    expect(number('最大宽度').props('value')).toBe(840)
    expect(number('右内边距').props('value')).toBe(14)
    expect(number('左内边距').props('value')).toBe(0)
    await control('恢复继承：左内边距').trigger('click')
    expect(last()?.[0]).toEqual({ tablet: { grow: 2 } })
    await apply()
    expect(document.activeElement).toBe(control('左内边距').element)
    expect(number('左内边距').props('value')).toBe(12)
    await panel.setProps({ device: 'mobile' })
    expect(select('列数').props('value')).toBe(1)
    expect(number('左内边距').props('value')).toBe(6)
    await control('间距联动').trigger('click')
    number('间距').vm.$emit('update:value', 0)
    expect(last()?.[0]).toEqual({ mobile: { self: 'center', gap: 0, columnGap: 0 } })
    await panel.setProps({ device: 'desktop' })
    expect(select('列数').props('value')).toBe(3)
    await control('内边距联动').trigger('click')
    number('内边距').vm.$emit('update:value', 4)
    expect(last()?.[0]).toEqual({ style: { maxWidth: 840, padding: 4, paddingLeft: 4 } })
    await apply()
    select('列数').vm.$emit('update:value', 0)
    expect(last()?.[0]).toEqual({ style: { maxWidth: 840, padding: 4, paddingLeft: 4, columns: 0 } })
    await panel.get('button.inspector-reset-all').trigger('click')
    expect(last()?.[0]).toEqual({ style: {}, tablet: {}, mobile: {} })
    await apply()
    expect(panel.props('node').customText).toBe('本地标题')
    expect(number('最大宽度').props('value')).toBeNull()
    expect(number('左内边距').props('value')).toBe(12)
    expect(number('上内边距').props('value')).toBe(24)
    expect(document.activeElement).toBe(panel.get('[role="status"]').element)
    expect(source).toEqual(before)
  })

  it.each(['heading', 'text', 'button', 'form', 'widget'] as const)(
    '%s 实例继承根文字样式，只覆盖本端样式，不开放内容和交互',
    async (kind) => {
      const source: DesignNode = {
        ...makeNode(kind),
        reusable: true,
        style: { fontFamily: 'serif', fontSize: 24, weight: 700, color: '#334455' },
        mobile: { fontSize: 18, lineHeight: 1.6 },
      }
      const node = { ...makeInstance(source), customText: '实例文案', mobile: { opacity: 80 } }
      const { panel, control, select, number, last, apply } = inspect(node, 'mobile', source)
      expect(control('文字').attributes('aria-expanded')).toBe('true')
      expect(panel.find('[aria-label="内容"], [aria-label="交互"], [aria-label="插入变量"]').exists()).toBe(false)
      expect(panel.findComponent(FlowEditor).exists()).toBe(false)
      expect(panel.findComponent(InspectorLink).exists()).toBe(false)
      expect(select('字体').props('value')).toBe('serif')
      expect(select('字重').props('value')).toBe(700)
      expect(number('行高').props('value')).toBe(1.6)
      expect(number('字号').props('value')).toBe(18)
      number('字号').vm.$emit('update:value', 26)
      expect(last()).toEqual([{ mobile: { opacity: 80, fontSize: 26 } }, node.id + ':mobile:fontSize'])
      await apply()
      await control('恢复继承：字号').trigger('click')
      expect(last()?.[0]).toEqual({ mobile: { opacity: 80 } })
      await apply()
      expect(number('字号').props('value')).toBe(18)
      expect(panel.props('node').customText).toBe('实例文案')
      expect(source.mobile).toEqual({ fontSize: 18, lineHeight: 1.6 })
    },
  )

  it.each(['button', 'form'] as const)(
    '%s 转发流程补丁，只有空流程按钮显示旧链接，实例没有交互入口',
    async (kind) => {
      const node = { ...makeNode(kind), steps: [] }
      const { panel, last, apply } = inspect(node)
      const editor = panel.getComponent(FlowEditor)
      expect(editor.props()).toMatchObject({ node, page: panel.props('page'), pages: panel.props('pages') })
      expect(panel.findComponent(InspectorLink).exists()).toBe(kind === 'button')
      const patch: NodePatch = { steps: [{ action: 'notice', target: '完成' }] }
      editor.vm.$emit('patch', patch)
      expect(last()).toEqual([patch])
      await apply()
      expect(panel.findComponent(InspectorLink).exists()).toBe(false)
      editor.vm.$emit('patch', { steps: [] })
      await apply()
      expect(panel.findComponent(InspectorLink).exists()).toBe(kind === 'button')
      const source = { ...node, reusable: true }
      await panel.setProps({ node: makeInstance(source), source })
      expect(panel.findComponent(FlowEditor).exists()).toBe(false)
      expect(panel.findComponent(InspectorLink).exists()).toBe(false)
      expect(panel.find('[aria-label="内容"], [aria-label="交互"]').exists()).toBe(false)
      expect(panel.find('[aria-label="文字"]').exists()).toBe(true)
      expect(panel.find('input[aria-label="最大宽度"]').exists()).toBe(true)
    },
  )
})
