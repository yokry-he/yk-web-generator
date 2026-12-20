// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import CanvasMinimap from './CanvasMinimap.vue'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
})

async function frame() {
  vi.advanceTimersToNextFrame()
  await nextTick()
}

async function setup() {
  vi.useFakeTimers()
  let resize!: () => void
  const disconnect = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    constructor(fn: () => void) { resize = fn }
    observe() {}
    disconnect = disconnect
  })
  const fillRect = vi.fn()
  const strokeRect = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect, strokeRect, scale: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  const viewport = document.createElement('div')
  const sheet = document.createElement('div')
  const surface = document.createElement('div')
  surface.className = 'yk-canvas-design'
  surface.tabIndex = -1
  document.body.append(viewport)
  viewport.append(sheet)
  sheet.append(surface)
  Object.defineProperties(viewport, {
    clientWidth: { value: 400 }, clientHeight: { value: 200 }, scrollHeight: { value: 2040 },
  })
  const scroll = vi.fn((x: number, y: number) => {
    viewport.scrollLeft = Math.max(0, Math.min(440, x))
    viewport.scrollTop = Math.max(0, Math.min(1840, y))
    viewport.dispatchEvent(new Event('scroll'))
  })
  viewport.scrollTo = (x?: number | ScrollToOptions, y?: number) => {
    if (typeof x === 'number') scroll(x, y ?? viewport.scrollTop)
    else scroll(x?.left ?? viewport.scrollLeft, x?.top ?? viewport.scrollTop)
  }
  viewport.getBoundingClientRect = () => new DOMRect(10, 40, 400, 200)
  let scale = 1
  const rect = (x: number, y: number, w: number, h: number) => new DOMRect(
    30 + x * scale - viewport.scrollLeft, 60 + y * scale - viewport.scrollTop, w * scale, h * scale,
  )
  sheet.getBoundingClientRect = () => rect(0, 0, 800, 1600)
  const add = (id: string, top: number, parent = surface) => {
    const node = document.createElement('div')
    parent.append(node)
    node.className = 'yk-canvas-node'
    node.dataset.nodeId = id
    node.getBoundingClientRect = vi.fn(() => rect(80, top, 400, 100))
    return node
  }
  const layer = add('first', 200)
  layer.classList.add('yk-canvas-selected')
  const instance = add('last', 1900)
  const scope = document.createElement('div')
  scope.className = 'yk-instance-scope'
  instance.append(scope)
  const nested = add('nested', 2200, scope)
  add('hidden', 3000).hidden = true
  const wrapper = mount(CanvasMinimap, { attachTo: document.body, props: { viewport, sheet, zoom: 100 } })
  const canvas = wrapper.get('canvas').element
  Object.defineProperties(canvas, { clientWidth: { value: 100 }, clientHeight: { value: 200 } })
  const track = wrapper.get<HTMLElement>('.minimap-track')
  track.element.getBoundingClientRect = () => new DOMRect(100, 50, 100, 200)
  track.element.setPointerCapture = vi.fn()
  track.element.releasePointerCapture = vi.fn()
  track.element.hasPointerCapture = () => true
  await nextTick()
  await frame()
  const view = () => wrapper.get<HTMLElement>('.minimap-view').element.style
  return {
    wrapper, track, view, fillRect, strokeRect, layer, nested, scroll, viewport, surface, disconnect, resize,
    zoom: async () => {
      scale = 2
      await wrapper.setProps({ zoom: 200 })
      await frame()
    },
  }
}

const down = { pointerId: 3, button: 0, clientX: 150, clientY: 150 }

it('只绘制实际外层，包含越过纸张底边的自由层，滚动只刷新裁剪后的视野框', async () => {
  const { fillRect, strokeRect, layer, nested, view, scroll, zoom, resize } = await setup()
  expect(fillRect.mock.calls).toEqual([[10, 20, 50, 10], [10, 190, 50, 10]])
  expect(strokeRect.mock.calls).toEqual([[10, 20, 50, 10]])
  expect(nested.getBoundingClientRect).not.toHaveBeenCalled()
  expect(view().height).toBe('9%')
  scroll(20, 120)
  scroll(220, 420)
  await frame()
  expect(view().getPropertyValue('--view-left')).toBe('25%')
  expect(view().getPropertyValue('--view-top')).toBe('20%')
  expect(parseFloat(view().height)).toBeCloseTo(10)
  expect(layer.getBoundingClientRect).toHaveBeenCalledTimes(1)
  expect(fillRect).toHaveBeenCalledTimes(2)
  await zoom()
  expect(view().getPropertyValue('--view-left')).toBe('12.5%')
  expect(view().width).toBe('25%')
  resize()
  resize()
  await frame()
  expect(layer.getBoundingClientRect).toHaveBeenCalledTimes(3)
})

it('点击框外居中，拖动视野保留抓点，错指针和解除捕获后不再滚动', async () => {
  const { track, scroll } = await setup()
  await track.trigger('pointerdown', down)
  expect(scroll).toHaveBeenLastCalledWith(220, 920)
  await track.trigger('pointerup', down)
  const inside = { ...down, clientX: 140, clientY: 148 }
  scroll.mockClear()
  await track.trigger('pointerdown', inside)
  await track.trigger('pointermove', { ...inside, pointerId: 5 })
  expect(scroll).not.toHaveBeenCalled()
  await track.trigger('pointermove', { ...inside, clientX: 150, clientY: 158 })
  expect(scroll).toHaveBeenLastCalledWith(300, 1020)
  await track.trigger('lostpointercapture', down)
  await track.trigger('pointerup', down)
  expect(scroll).toHaveBeenCalledTimes(1)
})

it('变换辅助层不触发重绘，图层内容和选区改变后合并重绘', async () => {
  const { surface, layer, fillRect, strokeRect } = await setup()
  const overlay = document.createElement('div')
  surface.parentElement!.append(overlay)
  overlay.style.left = '42px'
  await vi.advanceTimersByTimeAsync(40)
  expect(fillRect).toHaveBeenCalledTimes(2)
  layer.textContent = '更新图层'
  layer.classList.remove('yk-canvas-selected')
  layer.style.height = '88px'
  // happy-dom 异步投递变更，回调与模拟动画帧不一定在同一轮到达。
  // 等下一次绘制后再推进一帧，既检查更新到达，也检查没有重复绘制。
  await vi.waitFor(() => expect(fillRect).toHaveBeenCalledTimes(4), { interval: 16 })
  await frame()
  expect(fillRect).toHaveBeenCalledTimes(4)
  expect(strokeRect).toHaveBeenCalledTimes(1)
})

it('方向、翻页和首尾键只导航视口；Escape 关闭并恢复画布焦点', async () => {
  const { track, wrapper, viewport, surface } = await setup()
  track.element.focus()
  await track.trigger('keydown', { key: 'ArrowRight' })
  await track.trigger('keydown', { key: 'ArrowDown', shiftKey: true })
  expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([40, 100])
  await track.trigger('keydown', { key: 'PageDown' })
  expect(viewport.scrollTop).toBe(300)
  await track.trigger('keydown', { key: 'End' })
  expect(viewport.scrollTop).toBe(1840)
  await track.trigger('keydown', { key: 'Home' })
  expect(viewport.scrollTop).toBe(0)
  await track.trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('close')).toHaveLength(1)
  expect(document.activeElement).toBe(surface)
})

it('卸载时清除捕获、观察器与待绘制帧，后续滚动和布局变化不测量图层', async () => {
  const { wrapper, track, resize, layer, disconnect, scroll } = await setup()
  await track.trigger('pointerdown', down)
  resize()
  wrapper.unmount()
  expect(track.element.releasePointerCapture).toHaveBeenCalledWith(3)
  expect(disconnect).toHaveBeenCalled()
  layer.style.width = '75%'
  scroll(50, 100)
  await frame()
  expect(layer.getBoundingClientRect).toHaveBeenCalledTimes(1)
})
