// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NColorPicker } from 'naive-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import InspectorColor from './InspectorColor.vue'
import InspectorColorTools from './InspectorColorTools.vue'
import { colorShelf, favoriteLimit } from './colorShelf'
import { session } from '../studio'

enableAutoUnmount(afterEach)
beforeEach(() => {
  localStorage.clear()
  session.value.space = 'demo'
  const { state } = colorShelf.value
  state.favorites = []
  state.recent = []
  state.temporary = false
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function tools(value = '#ABcDEF') {
  const wrapper = mount(InspectorColor, {
    attachTo: document.body, props: { label: '背景色', placeholder: '透明', value },
  })
  const trigger = wrapper.get('[aria-label="背景色颜色工具"]')
  async function open() {
    await trigger.trigger('click')
    await flushPromises()
  }
  await open()
  const button = (name: string) => document.querySelector<HTMLButtonElement>('.color-tools [aria-label="' + name + '"]')!
  async function click(name: string) {
    button(name).click()
    await flushPromises()
  }
  return { wrapper, trigger, open, button, click }
}

describe('检查器色板', () => {
  it('跨同色节点复用空闲控件，丢弃草稿和旧拾色器事件，不干扰新节点', async () => {
    const wrapper = mount(InspectorColor, {
      attachTo: document.body,
      props: { context: 'a:desktop', label: '文字色', value: '#123456', placeholder: '默认' },
    })
    const input = wrapper.get<HTMLInputElement>('input')
    const picker = wrapper.getComponent(NColorPicker)
    const tools = wrapper.getComponent(InspectorColorTools)
    const swatch = wrapper.get('.inspector-color-trigger').element
    const toolButton = wrapper.get('.color-tools-trigger').element
    await input.setValue('#abc')
    await wrapper.setProps({ context: 'b:desktop' })
    expect(wrapper.get('input').element).toBe(input.element)
    expect(input.element.value).toBe('#123456')
    expect(wrapper.get('.inspector-color-trigger').element).toBe(swatch)
    expect(wrapper.get('.color-tools-trigger').element).toBe(toolButton)
    expect(tools.props('context')).toBe('b:desktop')
    tools.vm.$emit('pick', '#1234')
    tools.vm.$emit('pick', 'url(foo)')
    expect(wrapper.emitted('change')).toBeUndefined()
    const late = picker.props('onUpdate:value') as (value: string) => void
    picker.vm.$emit('update:show', true)
    await flushPromises()
    picker.vm.$emit('update:value', '#ababab')
    await wrapper.setProps({ context: 'c:desktop' })
    const current = wrapper.getComponent(NColorPicker)
    expect(current.props('show')).toBe(false)
    current.vm.$emit('update:show', true)
    await flushPromises()
    late('#bbccdd')
    current.vm.$emit('update:value', '#oops')
    current.vm.$emit('update:value', '#FF1111')
    expect(wrapper.emitted('change')).toEqual([['#ababab'], ['#ff1111']])
    expect(colorShelf.value.state.recent).toEqual([])
  })

  it('切换同色节点时关闭工具、终止取色，并忽略上一个节点的剪贴板结果', async () => {
    let signal!: AbortSignal
    let sample!: (data: { sRGBHex: string }) => void
    let paste!: (data: string) => void
    vi.stubGlobal('EyeDropper', class {
      open(options: { signal: AbortSignal }) {
        signal = options.signal
        return new Promise((resolve) => { sample = resolve })
      }
    })
    vi.spyOn(navigator.clipboard, 'readText').mockImplementation(() => new Promise<string>((resolve) => { paste = resolve }))
    const { wrapper, click, trigger, open } = await tools()
    await click('屏幕取色')
    await wrapper.setProps({ context: 'b:mobile' })
    expect(signal.aborted).toBe(true)
    expect(trigger.attributes('aria-expanded')).toBe('false')
    await open()
    await click('粘贴色值')
    await wrapper.setProps({ context: 'c:mobile' })
    expect(trigger.attributes('aria-expanded')).toBe('false')
    await open()
    sample({ sRGBHex: '#555555' })
    paste('#EEEEEE')
    await flushPromises()
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(wrapper.emitted('change')).toBeUndefined()
    expect(colorShelf.value.state.recent).toEqual([])
  })

  it('预览连续写入，最近颜色只记最终值，预设色在关闭时记入', async () => {
    const { wrapper, click } = await tools()
    await click('关闭颜色工具')
    const picker = wrapper.getComponent(NColorPicker)
    picker.vm.$emit('update:show', true)
    await flushPromises()
    picker.vm.$emit('update:value', '#001122')
    picker.vm.$emit('update:value', '#AAbbCC')
    expect(colorShelf.value.state.recent).toEqual([])
    picker.vm.$emit('complete', '#AAbbCC')
    expect(colorShelf.value.state.recent).toEqual(['#aabbcc'])
    picker.vm.$emit('update:value', '#001122')
    picker.vm.$emit('update:show', false)
    await flushPromises()
    expect(colorShelf.value.state.recent).toEqual(['#001122', '#aabbcc'])
    expect(wrapper.emitted('change')).toEqual([['#001122'], ['#aabbcc'], ['#001122']])
  })

  it('收藏与复制不修改设计稿，颜色可跨字段复用并恢复焦点', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const { wrapper, trigger, click, button } = await tools()
    await click('收藏当前颜色')
    await click('复制色值')
    expect(write).toHaveBeenCalledWith('#abcdef')
    expect(wrapper.emitted('change')).toBeUndefined()
    await click('关闭颜色工具')
    await wrapper.setProps({ value: '' })
    await trigger.trigger('click')
    await flushPromises()
    expect(button('复制色值').disabled).toBe(true)
    expect(button('收藏当前颜色').disabled).toBe(true)
    await click('收藏颜色 #abcdef')
    expect(wrapper.emitted('change')).toEqual([['#abcdef']])
    expect(document.activeElement).toBe(trigger.element)
    expect(colorShelf.value.state.recent).toEqual(['#abcdef'])
    await wrapper.setProps({ value: '#abcdef' })
    await trigger.trigger('click')
    await flushPromises()
    await click('取消收藏颜色')
    expect(colorShelf.value.state.favorites).toEqual([])
  })

  it('管理收藏不需要先把收藏色应用到图层', async () => {
    colorShelf.value.toggle('#223344')
    const { wrapper, click } = await tools()
    await click('管理收藏')
    await click('移除收藏 #223344')
    expect(colorShelf.value.state.favorites).toEqual([])
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it('只按需读取剪贴板，拒绝非六位颜色，权限失败不回写', async () => {
    const read = vi.spyOn(navigator.clipboard, 'readText')
      .mockResolvedValueOnce('url(foo)')
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValueOnce('  00FfCC  ')
    const { click, wrapper } = await tools()
    expect(read).not.toHaveBeenCalled()
    await click('粘贴色值')
    expect(document.querySelector('.color-status')?.textContent).toContain('六位')
    await click('粘贴色值')
    expect(document.querySelector('.color-status')?.textContent).toContain('剪贴板不可用')
    expect(wrapper.emitted('change')).toBeUndefined()
    await click('粘贴色值')
    expect(wrapper.emitted('change')).toEqual([['#00ffcc']])
  })

  it('原生取色按能力显示，取消不写入，成功只写规范色值', async () => {
    const open = vi.fn()
      .mockRejectedValueOnce(new DOMException('取消', 'AbortError'))
      .mockResolvedValueOnce({ sRGBHex: '#123ABC' })
    vi.stubGlobal('EyeDropper', class { open = open })
    const { click, wrapper } = await tools()
    await click('屏幕取色')
    expect(wrapper.emitted('change')).toBeUndefined()
    await click('屏幕取色')
    expect(wrapper.emitted('change')).toEqual([['#123abc']])
  })

  it('关闭工具或外部更新后，迟到的粘贴结果失效', async () => {
    vi.stubGlobal('EyeDropper', undefined)
    let resolve!: (value: string) => void
    vi.spyOn(navigator.clipboard, 'readText').mockImplementation(() => new Promise<string>((done) => { resolve = done }))
    const { click, button, wrapper } = await tools()
    expect(button('屏幕取色')).toBeNull()
    await click('粘贴色值')
    await wrapper.setProps({ value: '#aaaaaa' })
    resolve('#bbbbbb')
    await flushPromises()
    await click('粘贴色值')
    await click('关闭颜色工具')
    resolve('#ffffff')
    await flushPromises()
    expect(wrapper.emitted('change')).toBeUndefined()
    expect(colorShelf.value.state.recent).toEqual([])
  })

  it('去重限量、按空间隔离，存储失败后在内存保留色板', () => {
    for (let n = 0; n < favoriteLimit + 2; n++) {
      const color = '#' + n.toString(16).padStart(6, '0')
      colorShelf.value.toggle(color)
      colorShelf.value.remember(color)
    }
    colorShelf.value.remember('#00000F')
    expect(colorShelf.value.state.recent).toHaveLength(8)
    expect(new Set(colorShelf.value.state.recent).size).toBe(8)
    expect(colorShelf.value.state.recent[0]).toBe('#00000f')
    expect(colorShelf.value.state.favorites).toHaveLength(favoriteLimit)
    session.value.space = 'personal'
    expect(colorShelf.value.state.favorites).toEqual([])
    session.value.space = 'demo'
    expect(colorShelf.value.state.favorites).toHaveLength(favoriteLimit)
    vi.stubGlobal('localStorage', { setItem() { throw new Error('quota') } })
    colorShelf.value.remember('#abcdef')
    expect(colorShelf.value.state.temporary).toBe(true)
    expect(colorShelf.value.state.recent[0]).toBe('#abcdef')
  })
})
