// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesignNode, Device } from './model'
import TransformOverlay from './TransformOverlay.vue'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

const node: DesignNode = {
  id: '图层 "A"',
  kind: 'text',
  text: '',
  children: [],
  style: { position: 'absolute', x: 10, y: 20, width: 25 },
  tablet: { padding: 12 },
  mobile: { position: 'flow' },
}

async function setup(zoom = 100, device: Device = 'desktop', direct = false) {
  vi.useFakeTimers()
  let resize!: () => void
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect = disconnect
    },
  )
  const sheet = document.createElement('div')
  const parent = document.createElement('div')
  const layer = document.createElement('div')
  document.body.append(sheet)
  sheet.className = 'design-sheet'
  sheet.append(parent)
  parent.append(layer)
  layer.className = 'yk-canvas-selected'
  layer.dataset.nodeId = node.id
  const s = zoom / 100
  sheet.getBoundingClientRect = () => new DOMRect(10, 20, 400 * s, 300 * s)
  parent.getBoundingClientRect = sheet.getBoundingClientRect
  layer.getBoundingClientRect = () => new DOMRect(10 + 40 * s, 20 + 20 * s, 100 * s, 60 * s)
  const wrapper = mount(TransformOverlay, { attachTo: sheet, props: { node, zoom, device, direct } })
  const tick = async () => {
    vi.advanceTimersToNextFrame()
    await nextTick()
  }
  await nextTick()
  await tick()
  const handle = (label: string) => wrapper.get<HTMLButtonElement>(`[aria-label="${label}"]`)
  const capture = vi.fn()
  const release = vi.fn()
  for (const button of wrapper.findAll('button')) {
    button.element.setPointerCapture = capture
    button.element.hasPointerCapture = () => true
    button.element.releasePointerCapture = release
  }
  return { wrapper, handle, layer, tick, capture, release, resize, disconnect }
}

const down = { pointerId: 5, button: 0, clientX: 100, clientY: 100 }

describe('变换手柄', () => {
  it('偏心旋转按纸张缩放测量，取消不写入，松手只修改当前端一次', async () => {
    const { wrapper, handle, tick, layer } = await setup(150, 'tablet')
    await wrapper.setProps({ node: { ...node, style: { ...node.style, originX: 0, originY: 0 } } })
    const grip = handle('旋转图层')
    const start = { ...down, clientX: 70, clientY: 10 }
    const end = { ...down, clientX: 110, clientY: 51 }
    await grip.trigger('pointerdown', start)
    await grip.trigger('pointermove', end)
    await tick()
    expect(wrapper.get('.transform-readout').text()).toBe('旋转 90°')
    expect(layer.getAttribute('style')).toBeNull()
    await grip.trigger('keydown', { key: 'Escape' })
    await grip.trigger('pointerup', end)
    await grip.trigger('pointerdown', start)
    await grip.trigger('pointerup', start)
    expect(wrapper.emitted('patch')).toBeUndefined()
    await grip.trigger('pointerdown', start)
    await grip.trigger('pointerup', end)
    expect(wrapper.emitted('patch')).toEqual([[{ tablet: { padding: 12, rotation: 90 } }]])
    await grip.trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    expect(wrapper.emitted('patch')?.at(-1)).toEqual([{ tablet: { padding: 12, rotation: -15 } }])
  })

  it('定位层在低缩放保留八向手柄；流式层不出现反向手柄，居中键不修改定位', async () => {
    const { wrapper, handle } = await setup(50)
    expect(wrapper.findAll('.transform-handle')).toHaveLength(9)
    await handle('从左上角调整宽度和最小高度').trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    await handle('从上方调整最小高度').trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.emitted('patch')).toEqual([
      [{ style: { ...node.style, x: 7.5, width: 27.5 } }],
      [{ style: { ...node.style, y: 21, minHeight: 59 } }],
    ])
    await wrapper.setProps({ device: 'mobile' })
    expect(wrapper.findAll('.transform-handle')).toHaveLength(2)
    const width = handle('调整宽度')
    await width.trigger('pointerdown', down)
    await width.trigger('pointerup', { ...down, clientX: 110, ctrlKey: true })
    expect(wrapper.emitted('patch')?.at(-1)).toEqual([{ mobile: { position: 'flow', width: 30 } }])
  })

  it('拖动中切换等比和居中立即重算，精确读数与一次提交都使用原始快照', async () => {
    const { wrapper, tick, handle } = await setup(125, 'tablet')
    const grip = handle('从左上角调整宽度和最小高度')
    const end = { ...down, clientX: 86, clientY: 95 }
    await grip.trigger('pointerdown', down)
    await grip.trigger('pointermove', end)
    await tick()
    const info = () => wrapper.get('.transform-readout').text()
    expect(info()).toContain('111.2 × 64 px')
    await grip.trigger('keydown', { key: 'Shift', shiftKey: true })
    await tick()
    expect(info()).toContain('111.2 × 66.72 px')
    await grip.trigger('keydown', { key: 'Meta', metaKey: true, shiftKey: true })
    await tick()
    expect(info()).toContain('122.4 × 73.44 px')
    expect(info()).toContain('等比 · 居中')
    expect(info()).toContain('左 28.8  上 13.28')
    expect(wrapper.emitted('patch')).toBeUndefined()
    await grip.trigger('keyup', { key: 'Meta', shiftKey: true })
    await tick()
    expect(info()).toContain('111.2 × 66.72 px')
    expect(info()).not.toContain('居中')
    await grip.trigger('pointerup', { ...end, ctrlKey: true, shiftKey: true })
    expect(wrapper.emitted('patch')).toEqual([[{
      tablet: { padding: 12, width: 30.6, minHeight: 73.44, x: 7.2, y: 13.28 },
    }]])
  })

  it('自由布局缩放只改自由坐标；Escape 丢弃预览并保留历史', async () => {
    const { wrapper, layer, tick, handle } = await setup(100, 'tablet')
    layer.parentElement!.dataset.flow = 'free'
    const grip = handle('从左下角调整宽度和最小高度')
    const end = { ...down, clientX: 89, clientY: 106, ctrlKey: true }
    await grip.trigger('pointerdown', down)
    await grip.trigger('pointermove', end)
    await tick()
    await grip.trigger('keydown', { key: 'Escape' })
    await grip.trigger('pointerup', end)
    expect(wrapper.emitted('patch')).toBeUndefined()
    expect(wrapper.find('.transform-preview').exists()).toBe(false)
    await grip.trigger('pointerdown', down)
    await grip.trigger('pointerup', end)
    expect(wrapper.emitted('patch')).toEqual([[{
      tablet: { padding: 12, width: 30.5, minHeight: 72, freeX: 29, freeY: 14 },
    }]])
  })

  it('固定尺寸写像素，填充和包裹仅在调整该轴时切为固定，不复制其他继承字段', async () => {
    const { wrapper, handle } = await setup(100, 'tablet')
    const style = { ...node.style, widthMode: 'fixed', widthPx: 100, heightMode: 'hug', minHeight: 8 } as const
    await wrapper.setProps({ node: { ...node, style } })
    await handle('从左侧调整宽度').trigger('keydown', { key: 'ArrowLeft' })
    await handle('从上方调整高度').trigger('keydown', { key: 'ArrowDown' })
    await wrapper.setProps({ node: { ...node, style: { ...style, widthMode: 'fill' } } })
    const grip = handle('调整宽度和高度')
    await grip.trigger('pointerdown', down)
    await grip.trigger('pointerup', down)
    await grip.trigger('pointerdown', down)
    await grip.trigger('pointerup', { ...down, clientX: 120 })
    expect(wrapper.emitted('patch')).toEqual([
      [{ tablet: { padding: 12, widthPx: 101, x: 9.75 } }],
      [{ tablet: { padding: 12, heightMode: 'fixed', heightPx: 59, y: 21 } }],
      [{ tablet: { padding: 12, widthMode: 'fixed', widthPx: 120 } }],
    ])
  })

  it('样式拖动按滚动后的纸张原点结算；取消、错误指针和中间帧不写历史', async () => {
    const { wrapper, tick, layer, handle } = await setup(150, 'tablet', true)
    const grip = handle('调整左内边距')
    await grip.trigger('pointerdown', down)
    await grip.trigger('pointermove', { ...down, clientX: 130 })
    await tick()
    expect(wrapper.get('.transform-readout').text()).toContain('32 px')
    expect(layer.getAttribute('style')).toBeNull()
    await grip.trigger('keydown', { key: 'Escape' })
    await grip.trigger('pointerup', { ...down, clientX: 130 })
    expect(wrapper.emitted('patch')).toBeUndefined()
    await grip.trigger('pointerdown', down)
    layer.closest<HTMLElement>('.design-sheet')!.getBoundingClientRect = () => new DOMRect(-5, 20, 600, 450)
    await grip.trigger('pointerup', { ...down, pointerId: 9 })
    await grip.trigger('pointerup', { ...down, clientX: 130 })
    await grip.trigger('lostpointercapture', down)
    expect(wrapper.emitted('patch')).toEqual([[{ tablet: { padding: 12, paddingLeft: 42 } }]])
    expect(grip.attributes('data-canvas-key-scope')).toBeUndefined()
  })

  it('继承令牌只用于计算起点，独立圆角不会解除统一绑定', async () => {
    const { wrapper, handle } = await setup(200, 'desktop', true)
    await wrapper.setProps({
      node: { ...node, tokenRefs: [{ field: 'radius', tokenId: 'r' }] },
      tokens: new Map([['r', { id: 'r', name: '小圆角', kind: 'radius', value: 6 }]]),
    })
    const corner = handle('调整左上圆角')
    expect(corner.attributes('aria-valuenow')).toBe('6')
    await corner.trigger('keydown', { key: 'ArrowUp', shiftKey: true })
    expect(wrapper.emitted('patch')).toEqual([[{ style: { ...node.style, radiusTopLeft: 16 } }]])
    await wrapper.setProps({ node: { ...node, locked: true } })
    expect(wrapper.find('.direct-grip').exists()).toBe(false)
  })

  it('实例继承源组件的绝对定位，微调只覆盖当前端发生变化的坐标', async () => {
    const { wrapper, handle, tick } = await setup(100, 'tablet')
    const source = { ...node, id: 'source', reusable: true }
    await wrapper.setProps({
      node: { id: node.id, kind: 'instance', text: '', sourceId: source.id, style: {}, children: [] },
      source,
    })
    await tick()
    await handle('移动图层').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('patch')).toEqual([[{ tablet: { x: 10.25 } }]])
    expect(source.style.x).toBe(10)
  })
  it('帧内合并移动，按缩放后的吸附距离预览，松手使用最终坐标只提交一次', async () => {
    const { wrapper, handle, layer, tick, capture, release } = await setup(50, 'tablet')
    const move = handle('移动图层')
    await move.trigger('pointerdown', down)
    expect(capture).toHaveBeenCalledWith(5)
    await move.trigger('pointermove', { ...down, clientX: 120 })
    await move.trigger('pointermove', { ...down, clientX: 151, clientY: 153 })
    expect(wrapper.find('.transform-guide').exists()).toBe(false)
    await tick()
    expect(wrapper.findAll('.transform-guide')).toHaveLength(2)
    expect(wrapper.get('.transform-readout').text()).toContain('左 150')
    expect(layer.getAttribute('style')).toBeNull()
    expect(wrapper.emitted('patch')).toBeUndefined()
    await move.trigger('pointerup', { ...down, clientX: 160, clientY: 170, pointerId: 6 })
    expect(wrapper.emitted('patch')).toBeUndefined()
    await move.trigger('pointerup', { ...down, clientX: 165, clientY: 170 })
    await move.trigger('lostpointercapture', down)
    await tick()
    expect(wrapper.emitted('patch')).toEqual([[{ tablet: { padding: 12, x: 42.5, y: 160 } }]])
    expect(release).toHaveBeenCalledWith(5)
    expect(wrapper.find('.transform-readout').exists()).toBe(false)
  })

  it('150% 下的流式节点只有尺寸手柄，联合调整保留设备覆盖', async () => {
    const { wrapper, handle } = await setup(150, 'mobile')
    expect(wrapper.find('[aria-label="移动图层"]').exists()).toBe(false)
    const corner = handle('调整宽度和最小高度')
    await corner.trigger('pointerdown', down)
    await corner.trigger('pointerup', { ...down, clientX: 130, clientY: 115 })
    expect(wrapper.emitted('patch')).toEqual([[{ mobile: { position: 'flow', width: 30, minHeight: 70 } }]])
  })

  it.each(['pointercancel', 'lostpointercapture', 'Escape', 'blur', '切换设备', '卸载'])(
    '%s 丢弃未绘制的帧并清理捕获',
    async (reason) => {
      const { wrapper, handle, tick, release, disconnect } = await setup()
      const width = handle('调整宽度')
      await width.trigger('pointerdown', down)
      await width.trigger('pointermove', { ...down, clientX: 120 })
      if (reason === 'Escape') await width.trigger('keydown', { key: 'Escape' })
      else if (reason === 'blur') window.dispatchEvent(new Event('blur'))
      else if (reason === '切换设备') await wrapper.setProps({ device: 'mobile' })
      else if (reason === '卸载') wrapper.unmount()
      else await width.trigger(reason, down)
      await tick()
      expect(release).toHaveBeenCalledWith(5)
      if (reason === '卸载') expect(disconnect).toHaveBeenCalled()
      else {
        await width.trigger('pointerup', { ...down, clientX: 150 })
        expect(wrapper.find('.transform-readout').exists()).toBe(false)
      }
      expect(wrapper.emitted('patch')).toBeUndefined()
    },
  )

  it('跟随尺寸变化；方向键精调不吸附，Shift 加速；锁定时不显示手柄', async () => {
    const { wrapper, handle, layer, resize, tick } = await setup(100, 'tablet')
    layer.getBoundingClientRect = () => new DOMRect(50, 40, 160, 60)
    resize()
    await tick()
    expect(wrapper.get<HTMLElement>('.transform-box').element.style.width).toBe('160px')
    await handle('调整宽度').trigger('keydown', { key: 'ArrowLeft' })
    await handle('调整最小高度').trigger('keydown', { key: 'ArrowDown', shiftKey: true })
    await handle('移动图层').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('patch')).toEqual([
      [{ tablet: { padding: 12, width: 39.75 } }],
      [{ tablet: { padding: 12, minHeight: 70 } }],
      [{ tablet: { padding: 12, x: 10.25 } }],
    ])
    await wrapper.setProps({ node: { ...node, locked: true } })
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('无位移点击、选中图层被替换、进入行内编辑都不写入', async () => {
    const { wrapper, handle, layer } = await setup()
    const width = handle('调整宽度')
    await width.trigger('pointerdown', down)
    await width.trigger('pointerup', down)
    await width.trigger('pointerdown', down)
    layer.dataset.nodeId = 'other'
    await width.trigger('pointerup', { ...down, clientX: 120 })
    layer.classList.add('yk-canvas-editing')
    layer.dataset.nodeId = node.id
    await wrapper.setProps({ zoom: 75 })
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.emitted('patch')).toBeUndefined()
  })

  it('父级在拖动中锁定时拒绝提交', async () => {
    const { wrapper, handle, layer } = await setup()
    const height = handle('调整最小高度')
    await height.trigger('pointerdown', down)
    layer.parentElement!.dataset.locked = 'true'
    await height.trigger('pointerup', { ...down, clientY: 145 })
    expect(wrapper.emitted('patch')).toBeUndefined()
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('内容高度大于最小高度时，键盘基于显式的最小高度继续调整', async () => {
    const { wrapper, handle } = await setup()
    await wrapper.setProps({ node: { ...node, style: { minHeight: 24.5 } } })
    await handle('调整最小高度').trigger('keydown', { key: 'ArrowUp' })
    expect(wrapper.emitted('patch')).toEqual([[{ style: { minHeight: 23.5 } }]])
  })
})
