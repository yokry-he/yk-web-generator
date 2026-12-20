// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesignNode } from './model'
import TransformOverlay from './TransformOverlay.vue'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

const down = { pointerId: 8, button: 0, clientX: 100, clientY: 100 }
async function tick() {
  vi.advanceTimersToNextFrame()
  await nextTick()
}

async function setup(zoom = 100, width = 900) {
  vi.useFakeTimers()
  const viewport = document.createElement('div')
  const sheet = document.createElement('div')
  const parent = document.createElement('div')
  const layer = document.createElement('div')
  const peer = document.createElement('div')
  document.body.append(viewport)
  viewport.append(sheet)
  sheet.append(parent)
  parent.append(layer, peer)
  sheet.className = 'design-sheet'
  layer.className = 'yk-canvas-node yk-canvas-selected'
  layer.dataset.nodeId = 'instance'
  peer.className = 'yk-canvas-node'
  peer.dataset.nodeId = 'peer'
  const s = zoom / 100
  viewport.getBoundingClientRect = () => new DOMRect(10, 10, width, 260)
  const rect = (x: number, y: number, w: number, h: number) =>
    new DOMRect(40 + x * s - viewport.scrollLeft, 30 + y * s - viewport.scrollTop, w * s, h * s)
  sheet.getBoundingClientRect = () => rect(0, 0, 400, 300)
  parent.getBoundingClientRect = sheet.getBoundingClientRect
  layer.getBoundingClientRect = () => rect(40, 20, 100, 60)
  const measure = vi.fn(() => rect(174, 123, 40, 40))
  peer.getBoundingClientRect = measure
  const source: DesignNode = {
    id: 'source',
    kind: 'button',
    text: '确认',
    style: { position: 'absolute', width: 25, x: 10, y: 20 },
    children: [],
    reusable: true,
  }
  const node: DesignNode = {
    id: 'instance',
    kind: 'instance',
    text: '',
    children: [],
    sourceId: source.id,
    style: {},
    tablet: { buttonMode: 'selected' },
    mobile: { position: 'flow' },
  }
  const wrapper = mount(TransformOverlay, { attachTo: sheet, props: { node, source, device: 'tablet', zoom } })
  await nextTick()
  await tick()
  const handle = (name: string) => {
    const grip = wrapper.get<HTMLButtonElement>('.transform-' + name)
    grip.element.setPointerCapture = vi.fn()
    grip.element.hasPointerCapture = () => true
    grip.element.releasePointerCapture = vi.fn()
    return grip
  }
  return { wrapper, sheet, viewport, measure, handle }
}

it('移动实例时只测量一次，滚动重算预览与窄屏提示，结束后只有一次本地覆盖', async () => {
  const { wrapper, sheet, viewport, measure, handle } = await setup(50, 196)
  const move = handle('move')
  expect(measure).not.toHaveBeenCalled()
  await move.trigger('pointerdown', down)
  expect(measure).toHaveBeenCalledTimes(1)
  const query = vi.spyOn(sheet, 'querySelector')
  const end = { ...down, clientX: 110 }
  await move.trigger('pointermove', end)
  await tick()
  expect(wrapper.find('.transform-guide').exists()).toBe(false)
  viewport.scrollLeft = 5
  viewport.dispatchEvent(new Event('scroll'))
  await tick()
  const guide = wrapper.get<HTMLElement>('.transform-guide-x')
  expect(guide.element.style.left).toBe('174px')
  expect(guide.element.style.top).toBe('20px')
  expect(guide.element.style.height).toBe('143px')
  const info = wrapper.get<HTMLElement>('.transform-readout')
  expect(info.text()).toContain('同级 纵距 43 px')
  expect(info.element.style.width).toBe('184px')
  const origin = sheet.getBoundingClientRect()
  expect(parseFloat(info.element.style.left) + origin.left).toBe(16)
  expect(parseFloat(info.element.style.top) + origin.top).toBeGreaterThan(origin.top + 163 * 0.5)
  expect(query).not.toHaveBeenCalled()
  expect(wrapper.emitted('patch')).toBeUndefined()
  await move.trigger('pointerup', end)
  expect(wrapper.emitted('patch')).toEqual([[{ tablet: { buttonMode: 'selected', x: 18.5 } }]])
  expect(measure).toHaveBeenCalledTimes(1)
  expect(wrapper.find('.transform-guide').exists()).toBe(false)
})

it('窗口滚动改变纸张原点时，静止指针重新吸附并按新坐标提交，不重测邻层', async () => {
  const { wrapper, sheet, measure, handle } = await setup()
  const peer = sheet.querySelector<HTMLElement>('[data-node-id="peer"]')!
  measure.mockReturnValue(new DOMRect(214, 50, 40, 40))
  const other = document.createElement('div')
  other.dataset.nodeId = 'other'
  other.getBoundingClientRect = () => new DOMRect(394, 50, 40, 40)
  peer.after(other)
  await tick()
  const grip = handle('move')
  const end = { ...down, clientX: 280 }
  await grip.trigger('pointerdown', down)
  await grip.trigger('pointermove', end)
  await tick()
  // 指针落在 220，距左侧邻层右边缘恰好 6px，滚动前先贴边。
  expect(wrapper.get('.transform-readout').text()).toContain('画布 X 214 · Y 20 px')
  expect(wrapper.get<HTMLElement>('.transform-guide-x').element.style.left).toBe('214px')
  expect(wrapper.find('.smart-gap-equal').exists()).toBe(false)
  sheet.getBoundingClientRect = () => new DOMRect(28, 30, 400, 300)
  window.dispatchEvent(new Event('scroll'))
  await tick()
  expect(wrapper.get('.transform-readout').text()).toContain('画布 X 234 · Y 20 px')
  expect(wrapper.find('.transform-guide-x').exists()).toBe(false)
  expect(wrapper.findAll('.smart-gap-equal').map(mark => mark.text())).toEqual(['20', '20'])
  await grip.trigger('pointerup', end)
  expect(wrapper.emitted('patch')).toEqual([[{ tablet: { buttonMode: 'selected', x: 58.5 } }]])
  expect(measure).toHaveBeenCalledTimes(1)
  expect(wrapper.find('.smart-gap').exists()).toBe(false)
})

it('按下与松开 Alt 即时切换，松手前关闭吸附以最后状态结算', async () => {
  const { wrapper, handle } = await setup(150)
  const resize = handle('resize')
  const end = { ...down, clientX: 148, clientY: 160 }
  await resize.trigger('pointerdown', down)
  await resize.trigger('pointermove', end)
  await tick()
  expect(wrapper.findAll('.transform-peer-guide')).toHaveLength(2)
  await resize.trigger('keydown', { key: 'Alt', altKey: true })
  await tick()
  expect(wrapper.find('.transform-guide').exists()).toBe(false)
  expect(wrapper.get('.transform-readout').text()).not.toContain('同级')
  await resize.trigger('keyup', { key: 'Alt' })
  await tick()
  expect(wrapper.findAll('.transform-peer-guide')).toHaveLength(2)
  await wrapper.setProps({ snap: false })
  await resize.trigger('pointerup', end)
  await tick()
  expect(wrapper.emitted('patch')).toEqual([[{ tablet: { buttonMode: 'selected', width: 33, minHeight: 100 } }]])
})

it('关闭时不测同级也不吸附父级；开启后方向键仍然微调，流式节点仅保留父级', async () => {
  const { wrapper, handle, measure } = await setup()
  await wrapper.setProps({ snap: false })
  const width = handle('width')
  await width.trigger('pointerdown', down)
  await width.trigger('pointermove', { ...down, clientX: 160 })
  await tick()
  expect(wrapper.find('.transform-guide').exists()).toBe(false)
  await width.trigger('pointerup', { ...down, clientX: 158 })
  await wrapper.setProps({ snap: true })
  await width.trigger('keydown', { key: 'ArrowRight' })
  await wrapper.setProps({ device: 'mobile' })
  await width.trigger('pointerdown', down)
  await width.trigger('pointerup', { ...down, clientX: 132 })
  await width.trigger('pointerdown', down)
  await width.trigger('pointerup', { ...down, clientX: 158 })
  expect(measure).not.toHaveBeenCalled()
  expect(wrapper.emitted('patch')).toEqual([
    [{ tablet: { buttonMode: 'selected', width: 39.5 } }],
    [{ tablet: { buttonMode: 'selected', width: 25.25 } }],
    [{ mobile: { position: 'flow', width: 33 } }],
    [{ mobile: { position: 'flow', width: 40 } }],
  ])
})

it('取消后清除线段与待处理帧，下次拖动重新测量', async () => {
  const { wrapper, handle, measure } = await setup()
  const height = handle('height')
  const end = { ...down, clientY: 140 }
  await height.trigger('pointerdown', down)
  await height.trigger('pointermove', end)
  await tick()
  expect(wrapper.get('.transform-readout').text()).toContain('同级 横距 34 px')
  await height.trigger('pointermove', end)
  await height.trigger('keydown', { key: 'Escape' })
  await height.trigger('pointerup', end)
  await tick()
  expect(wrapper.find('.transform-peer-guide').exists()).toBe(false)
  expect(wrapper.emitted('patch')).toBeUndefined()
  measure.mockReturnValue(new DOMRect(214, 146, 40, 40))
  await height.trigger('pointerdown', down)
  await height.trigger('pointerup', end)
  expect(measure).toHaveBeenCalledTimes(2)
  expect(wrapper.emitted('patch')).toEqual([[{ tablet: { buttonMode: 'selected', minHeight: 96 } }]])
})

it('同级重排时丢弃过期快照，不把旧参考线写回实例', async () => {
  const { wrapper, sheet, handle } = await setup()
  const move = handle('move')
  const end = { ...down, clientX: 132 }
  await move.trigger('pointerdown', down)
  await move.trigger('pointermove', end)
  await tick()
  expect(wrapper.find('.transform-peer-guide').exists()).toBe(true)
  sheet.querySelector<HTMLElement>('[data-node-id="peer"]')!.style.left = '80px'
  await vi.waitFor(() => expect(wrapper.find('.transform-peer-guide').exists()).toBe(false))
  await move.trigger('pointerup', end)
  expect(wrapper.emitted('patch')).toBeUndefined()
})
