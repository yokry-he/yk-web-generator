// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NColorPicker, NInput, NInputNumber, NRadioGroup, NSelect } from 'naive-ui'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { makeNode } from './engine'
import InspectorColor from './InspectorColor.vue'
import InspectorPanel from './InspectorPanel.vue'
import type { DesignNode, DesignPage, Device, NodePatch, WidgetConfig } from './model'
import WidgetEditor from './WidgetEditor.vue'

enableAutoUnmount(afterEach)

function inspect(node: DesignNode, device: Device = 'desktop', nodes = [node]) {
  const page: DesignPage = { id: 'home', name: '首页', nodes }
  const other = { id: 'other', name: '其他页', nodes: [makeNode('section')] }
  const wrapper = mount(InspectorPanel, {
    attachTo: document.body,
    props: {
      node,
      device,
      page,
      pages: [page, other],
      assets: {},
      variables: [
        { key: 'Name', value: '小林' },
        { key: 'name', value: '小周' },
      ],
    },
  })
  const select = (label: string) =>
    wrapper.findAllComponents(NSelect).find((item) => item.vm.$attrs['aria-label'] === label)!
  const number = (label: string) =>
    wrapper.findAllComponents(NInputNumber).find((item) => item.props('inputProps')?.['aria-label'] === label)!
  const patch = () => wrapper.emitted<[NodePatch, string?]>('patch')?.at(-1)?.[0]
  return { wrapper, select, number, patch }
}

describe('属性面板', () => {
  it('同样式连续换层后不复用颜色草稿，换端和撤销都显示实际值', async () => {
    const a = { ...makeNode('heading'), style: { background: '#112233' } }
    const b = { ...makeNode('heading'), style: { ...a.style }, mobile: { background: '#445566' } }
    const { wrapper, patch } = inspect(a, 'desktop', [a, b])
    const color = () => wrapper.get<HTMLInputElement>('input[aria-label="背景色十六进制值"]')
    await wrapper.setProps({ node: b })
    await color().setValue('#12')
    await wrapper.setProps({ node: a })
    expect(color().element.value).toBe('#112233')
    await wrapper.setProps({ node: b, device: 'mobile' })
    expect(color().element.value).toBe('#445566')
    await color().setValue('#777777')
    expect(patch()).toEqual({ mobile: { background: '#777777' } })
    await wrapper.setProps({ node: { ...b, ...patch() } })
    await wrapper.setProps({ node: b })
    expect(color().element.value).toBe('#445566')
  })

  it('旧容器默认弹性，切到网格保留方向和间距；空格切换初始隐藏', async () => {
    const node = makeNode('section')
    const { wrapper, select, patch } = inspect(node)
    expect(select('列数').props('value')).toBe(0)
    expect(
      select('列数')
        .props('options')
        ?.map((option) => option.value),
    ).toEqual([0, 1, 2, 3, 4, 5, 6])
    select('列数').vm.$emit('update:value', 6)
    expect(patch()).toEqual({ style: { ...node.style, columns: 6 } })
    expect(node.style.columns).toBeUndefined()
    await wrapper.setProps({ node: { ...node, ...patch() } })
    expect(wrapper.find('[aria-label="方向"]').exists()).toBe(false)
    expect(wrapper.find('input[aria-label="间距"]').exists()).toBe(true)
    expect(select('对齐').props('options')?.[0].label).toBe('顶部')
    const visibility = wrapper.get('[aria-label="初始隐藏"]')
    await visibility.trigger('keydown', { key: ' ' })
    await visibility.trigger('keyup', { key: ' ' })
    expect(patch()).toEqual({ hidden: true })
  })

  it('移动端可以显式覆盖为弹性和无阴影，单项恢复不影响其他样式', async () => {
    const node = { ...makeNode('section'), style: { columns: 3, shadow: 'md' } as const, mobile: { gap: 8 } }
    const { wrapper, select, patch } = inspect(node, 'mobile')
    expect(select('列数').props('value')).toBe(3)
    select('列数').vm.$emit('update:value', 0)
    expect(patch()).toEqual({ mobile: { gap: 8, columns: 0 } })
    await wrapper.setProps({ node: { ...node, ...patch() } })
    expect(wrapper.find('[aria-label="方向"]').exists()).toBe(true)
    select('阴影').vm.$emit('update:value', 'none')
    expect(patch()).toEqual({ mobile: { gap: 8, columns: 0, shadow: 'none' } })
    await wrapper.setProps({ node: { ...node, ...patch() } })
    await wrapper.get('[aria-label="恢复继承：列数"]').trigger('click')
    expect(patch()).toEqual({ mobile: { gap: 8, shadow: 'none' } })
    expect(node.mobile).toEqual({ gap: 8 })
  })

  it('边框宽度取整限幅，颜色独立于背景和文字，忽略无效色值', () => {
    const node = { ...makeNode('button'), style: { color: '#aabbcc', background: '#ffffff' } }
    const { wrapper, number, patch } = inspect(node)
    const width = number('边框宽度')
    for (const [input, expected] of [
      [-1, 0],
      [3.6, 4],
      [15, 12],
    ]) {
      width.vm.$emit('update:value', input)
      expect(patch()).toEqual({ style: { ...node.style, borderWidth: expected } })
    }
    const border = wrapper
      .findAllComponents(NColorPicker)
      .find((item) => item.find('[aria-label="边框色"]').exists())!
    border.vm.$emit('update:value', '#EE9900')
    expect(patch()).toEqual({ style: { ...node.style, borderColor: '#ee9900' } })
    border.vm.$emit('update:value', '#1234')
    expect(wrapper.emitted('patch')).toHaveLength(4)
  })

  it('平板和移动端独立继承桌面，切换设备不串值，全部恢复仅清空当前覆盖', async () => {
    const node: DesignNode = {
      ...makeNode('text'),
      style: { fontFamily: 'serif', lineHeight: 1.25, opacity: 85, hover: 'grow' },
      tablet: { fontFamily: 'mono', opacity: 0 },
      mobile: { lineHeight: 1.75, hover: 'none' },
    }
    const { wrapper, select, number, patch } = inspect(node, 'tablet')
    expect(wrapper.text()).toContain('平板端覆盖 2 项')
    expect(select('字体').props('value')).toBe('mono')
    expect(select('悬停效果').props('value')).toBe('grow')
    expect(number('行高').props('value')).toBe(1.25)
    expect(number('不透明度').props('value')).toBe(0)
    select('悬停效果').vm.$emit('update:value', 'lift')
    expect(patch()).toEqual({ tablet: { ...node.tablet, hover: 'lift' } })
    await wrapper.get('[aria-label="恢复继承：不透明度"]').trigger('click')
    expect(patch()).toEqual({ tablet: { fontFamily: 'mono' } })
    await wrapper.get('.inspector-reset-all').trigger('click')
    expect(patch()).toEqual({ tablet: {} })
    expect(document.activeElement).toBe(wrapper.get('[role="status"]').element)
    await wrapper.setProps({ device: 'mobile' })
    expect(select('字体').props('value')).toBe('serif')
    expect(select('悬停效果').props('value')).toBe('none')
    expect(number('不透明度').props('value')).toBe(85)
    select('字体').vm.$emit('update:value', 'sans')
    expect(patch()).toEqual({ mobile: { ...node.mobile, fontFamily: 'sans' } })
    await wrapper.setProps({ device: 'desktop' })
    expect(wrapper.find('.inspector-reset-all').exists()).toBe(false)
    expect(number('行高').props('value')).toBe(1.25)
    expect(node.tablet).toEqual({ fontFamily: 'mono', opacity: 0 })
  })

  it('绝对定位显示坐标，返回普通布局保留坐标，旧稿不持久化面板默认值', async () => {
    const node = makeNode('image')
    const { wrapper, select, number, patch } = inspect(node)
    expect(select('定位').props('value')).toBe('flow')
    expect(wrapper.find('input[aria-label="水平位置"]').exists()).toBe(false)
    select('定位').vm.$emit('update:value', 'absolute')
    expect(patch()).toEqual({ style: { ...node.style, position: 'absolute' } })
    await wrapper.setProps({ node: { ...node, ...patch() } })
    expect(number('垂直位置').props('value')).toBe(0)
    for (const slider of wrapper.findAll('[role="slider"]')) {
      const label = document.getElementById(slider.attributes('aria-labelledby') ?? '')
      expect(label?.textContent).toBeTruthy()
      expect(slider.element.closest('.inspector-row')?.contains(label)).toBe(true)
    }
    const input = wrapper.get('input[aria-label="水平位置"]')
    await input.setValue('12.375')
    await input.trigger('keydown', { key: 'Enter' })
    const expected = { ...node.style, position: 'absolute', x: 12.375 }
    expect(patch()).toEqual({ style: expected })
    await wrapper.setProps({ node: { ...node, ...patch() } })
    select('定位').vm.$emit('update:value', 'flow')
    expect(patch()).toEqual({ style: { ...expected, position: 'flow' } })
    expect(node.style).not.toHaveProperty('x')
  })

  it('新数值接受小数并按契约限幅，连续编辑按设备和字段合并', () => {
    const node: DesignNode = {
      ...makeNode('heading'),
      style: { position: 'absolute', gradientEnd: '#abcdef' },
      tablet: { shadow: 'sm' },
    }
    const { wrapper, number } = inspect(node, 'tablet')
    for (const [label, key, min, max, fraction] of [
      ['水平位置', 'x', 0, 100, 17.25],
      ['垂直位置', 'y', 0, 3200, 3199.75],
      ['行高', 'lineHeight', 1, 3, 1.625],
      ['渐变角度', 'gradientAngle', 0, 360, 15.55],
      ['不透明度', 'opacity', 0, 100, 67.75],
      ['背景模糊', 'blur', 0, 32, 6.25],
    ] as const) {
      const control = number(label)
      expect(control.props('inputProps')?.inputmode).toBe('decimal')
      for (const value of [min - 1, fraction, max + 1]) {
        control.vm.$emit('update:value', value)
        expect(wrapper.emitted('patch')?.at(-1)).toEqual([
          { tablet: { shadow: 'sm', [key]: Math.max(min, Math.min(max, value)) } },
          node.id + ':tablet:' + key,
        ])
      }
      control.vm.$emit('update:value', Number.NaN)
      control.vm.$emit('update:value', Infinity)
    }
    expect(wrapper.emitted('patch')).toHaveLength(18)
  })

  it('关闭继承的渐变写入空串，恢复时只移除终色覆盖；取色器不接收空串', async () => {
    const node = {
      ...makeNode('section'),
      style: { background: '#aaaaaa', gradientEnd: '#ffffff' },
      tablet: { gradientAngle: 0 },
    }
    const { wrapper, number, patch } = inspect(node, 'tablet')
    expect(number('渐变角度').props('value')).toBe(0)
    await wrapper.get('[aria-label="关闭渐变"]').trigger('click')
    expect(patch()).toEqual({ tablet: { gradientAngle: 0, gradientEnd: '' } })
    await wrapper.setProps({ node: { ...node, ...patch() } })
    const end = wrapper.findAllComponents(InspectorColor).find((item) => item.props('label') === '渐变终色')!
    expect(document.activeElement).toBe(end.element.closest('.inspector-row'))
    expect(end.getComponent(NColorPicker).props('value')).toBeNull()
    expect(wrapper.find('input[aria-label="渐变角度"]').exists()).toBe(false)
    await wrapper.get('[aria-label="恢复继承：渐变终色"]').trigger('click')
    expect(patch()).toEqual({ tablet: { gradientAngle: 0 } })
    await wrapper.setProps({ node: { ...node, ...patch() } })
    expect(document.activeElement).toBe(end.element.closest('.inspector-row'))
    expect(end.getComponent(NColorPicker).props('value')).toBe('#ffffff')
    await end.get('input').setValue('EE0099')
    expect(patch()).toEqual({ tablet: { gradientAngle: 0, gradientEnd: '#ee0099' } })
    await wrapper.setProps({ device: 'desktop' })
    await wrapper.get('[aria-label="清除渐变终色"]').trigger('click')
    expect(patch()).toEqual({ style: { background: '#aaaaaa' } })
  })

  it('颜色输入只传递单个键盘事件函数，回车和 Escape 都能退出无效草稿', async () => {
    const warnings: string[] = []
    const wrapper = mount(InspectorColor, {
      props: { label: '背景色', value: '#aabbcc', placeholder: '透明' },
      global: { config: { warnHandler: (message) => warnings.push(message) } },
    })
    expect(wrapper.getComponent(NInput).props('onKeydown')).toBeTypeOf('function')
    const input = wrapper.get<HTMLInputElement>('input[aria-label="背景色十六进制值"]')
    for (const key of ['Escape', 'Enter']) {
      await input.setValue('#123')
      await input.trigger('keydown', { key })
      expect(input.element.value).toBe('#aabbcc')
    }
    await input.setValue('EE9900')
    expect(wrapper.emitted('change')).toEqual([['#ee9900']])
    expect(warnings).toEqual([])
  })

  it('按钮只选择本页的容器，切回链接和撤销不丢失原地址', async () => {
    const button = { ...makeNode('button'), href: '#other' }
    const nested = makeNode('section')
    const outer = { ...makeNode('section'), children: [button, nested] }
    const { wrapper, select, patch } = inspect(button, 'desktop', [outer])
    const action = wrapper.getComponent(NRadioGroup)
    action.vm.$emit('update:value', 'toggle')
    await nextTick()
    const target = select('目标容器')
    expect(target.props('options')).toEqual([
      { label: '1 · ' + outer.text, value: outer.id },
      { label: '1.2 · ' + nested.text, value: nested.id },
    ])
    target.vm.$emit('update:value', button.id)
    expect(patch()).toBeUndefined()
    target.vm.$emit('update:value', nested.id)
    expect(patch()).toEqual({ toggleTarget: nested.id })
    await wrapper.setProps({ node: { ...button, ...patch() } })
    action.vm.$emit('update:value', 'link')
    expect(patch()).toEqual({ toggleTarget: '' })
    await wrapper.setProps({ node: { ...button, ...patch() } })
    expect(select('链接目标').props('value')).toBe('#other')
    await wrapper.setProps({ node: { ...button, toggleTarget: nested.id } })
    expect(select('目标容器').props('value')).toBe(nested.id)
  })

  it('旧按钮的 # 默认显示无链接，手动输入锚点时保留开头的 #', async () => {
    const node = makeNode('button')
    const { wrapper, select, patch } = inspect(node)
    expect(select('链接目标').props('value')).toBe('')
    await wrapper.setProps({ node: { ...node, href: '/old' } })
    const input = wrapper.get<HTMLInputElement>('input[aria-label="自定义链接"]')
    await input.setValue('#')
    await wrapper.setProps({ node: { ...node, ...patch() } })
    expect(input.element.value).toBe('#')
    await input.setValue('#info')
    expect(patch()).toEqual({ href: '#info' })
  })

  it.each(['text', 'heading', 'button'] as const)('%s 保留变量大小写，在选区插入并恢复焦点', async (kind) => {
    const node = { ...makeNode(kind), text: '𠮷野，顾客好' }
    const { wrapper, select, patch } = inspect(node)
    const input = wrapper.get<HTMLInputElement | HTMLTextAreaElement>(
      kind === 'button' ? 'input' : 'textarea',
    ).element
    input.focus()
    input.setSelectionRange(4, 6)
    input.blur()
    select('插入变量').vm.$emit('update:value', 'Name')
    expect(patch()).toEqual({ text: '𠮷野，{{Name}}好' })
    await wrapper.setProps({ node: { ...node, ...patch() } })
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe('𠮷野，{{Name}}'.length)
    await wrapper.setProps({ variables: [] })
    expect(wrapper.find('[aria-label="插入变量"]').exists()).toBe(false)
  })

  it('表单标题、表单配置各自更新，不展示变量和容器专属设置', async () => {
    const node = makeNode('form')
    const { wrapper, patch } = inspect(node)
    await wrapper.get('input[aria-label="表单标题"]').setValue('联系我')
    expect(patch()).toEqual({ text: '联系我' })
    const submit = wrapper.get('input[aria-label="提交按钮"]')
    await submit.setValue('发送')
    await submit.trigger('keydown', { key: 'Enter' })
    expect(patch()).toEqual({ form: { ...node.form, submit: '发送' } })
    expect(wrapper.find('[aria-label="插入变量"], [aria-label="初始隐藏"], [aria-label="列数"]').exists()).toBe(
      false,
    )
  })

  it('组件标题、配置和设备样式互相独立，切换节点移除组件编辑器', async () => {
    const node = makeNode('widget')
    const { wrapper, number, patch } = inspect(node, 'mobile')
    const assets = { cabin: 'data:image/webp;base64,AAAA' }
    await wrapper.setProps({ assets })
    const editor = wrapper.getComponent(WidgetEditor)
    expect(editor.props('config')).toEqual(node.widget)
    expect(editor.props('assets')).toEqual(assets)
    await wrapper.get('input[aria-label="组件标题"]').setValue('活动日程')
    expect(patch()).toEqual({ text: '活动日程' })
    const widget: WidgetConfig = { kind: 'table', items: [{ label: '上午', value: '导览' }] }
    editor.vm.$emit('change', widget)
    expect(patch()).toEqual({ widget })
    number('字号').vm.$emit('update:value', 22)
    expect(patch()).toEqual({ mobile: { fontSize: 22 } })
    await wrapper.setProps({ node: makeNode('heading') })
    expect(wrapper.findComponent(WidgetEditor).exists()).toBe(false)
  })

  it('分组可独立折叠，保持焦点和展开状态，不写文档', async () => {
    const node = makeNode('text')
    const { wrapper, patch } = inspect(node)
    const trigger = wrapper.get<HTMLButtonElement>('button[aria-label="文字"]')
    const region = wrapper.get('#' + trigger.attributes('aria-controls'))
    trigger.element.focus()
    await trigger.trigger('click')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(region.isVisible()).toBe(false)
    expect(wrapper.get('input[aria-label="宽度"]').isVisible()).toBe(true)
    await wrapper.setProps({ node: { ...node, text: '新内容' } })
    expect(document.activeElement).toBe(trigger.element)
    expect(region.isVisible()).toBe(false)
    await trigger.trigger('click')
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(region.isVisible()).toBe(true)
    expect(patch()).toBeUndefined()
  })

  it.each(['booking', 'divider'] as const)('%s 不展示无效内容和文字属性', (kind) => {
    const { wrapper } = inspect(makeNode(kind))
    expect(wrapper.find('button[aria-label="内容"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="文字"]').exists()).toBe(false)
    expect(wrapper.find('input[aria-label="字号"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="插入变量"]').exists()).toBe(false)
    expect(wrapper.find('input[aria-label="边框宽度"]').exists()).toBe(true)
  })
})
