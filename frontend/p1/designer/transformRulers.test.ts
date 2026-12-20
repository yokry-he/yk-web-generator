// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { distance, guideValue, layerDistance, rulerTicks } from './transformRulers'
import { transform, type TransformFrame } from './transform'
import CanvasRulers from './CanvasRulers.vue'
import CanvasMeasure from './CanvasMeasure.vue'

enableAutoUnmount(afterEach)
afterEach(() => document.body.replaceChildren())

const range = { origin: -120, scale: 1.5, view: 640, length: 900 }
const frame: TransformFrame = {
  parent: { left: 40, top: 100, width: 400, height: 300 },
  box: { left: 70, top: 160, width: 60, height: 60 },
  widthBase: 400,
  guides: [{ id: 1, axis: 'x', at: 175 }, { id: 2, axis: 'y', at: 259 }],
}

function viewportFixture() {
  const viewport = document.createElement('div')
  const sheet = document.createElement('div')
  viewport.append(sheet)
  document.body.append(viewport)
  viewport.getBoundingClientRect = () => new DOMRect(20, 80, 640, 480)
  Object.defineProperties(viewport, { clientWidth: { value: 640 }, clientHeight: { value: 480 } })
  sheet.getBoundingClientRect = () => new DOMRect(-100, 110, 1350, 900)
  return { sheet, viewport, zoom: 150 }
}

const down = { pointerId: 2, button: 0, clientX: 100, clientY: 70 }
function capture(el: HTMLElement) {
  el.setPointerCapture = vi.fn()
  el.hasPointerCapture = () => true
  el.releasePointerCapture = vi.fn()
}

describe('标尺和参考线', () => {
  it('只绘制可见刻度，刻度和指针同源，间隔适应 5% 到 200%', () => {
    for (const scale of [0.05, 0.25, 1, 1.5, 2]) {
      const marks = rulerTicks({ ...range, scale })
      expect(marks.every((m) => m.offset >= 0 && m.offset <= range.view)).toBe(true)
      const major = marks.filter((m) => m.major)
      expect(major[1].offset - major[0].offset).toBeGreaterThanOrEqual(56)
    }
    expect(guideValue(range, 30)).toBe(100)
    expect(guideValue(range, 5000)).toBe(900)
    expect(rulerTicks({ ...range, scale: 0 })).toEqual([])
  })

  it('移动对齐中心或边缘、缩放对齐末端；关闭吸附、越界或父级更近时不抢占', () => {
    expect(transform(frame, 'move', 72, 38, 4)).toMatchObject({
      guideX: 175, guideY: 259, box: { left: 145, top: 199 },
    })
    expect(transform(frame, 'resize', 42, 37, 4).box).toMatchObject({ width: 105, height: 99 })
    expect(transform(frame, 'move', 72, 38, 0).box).toMatchObject({ left: 142, top: 198 })
    expect(transform({ ...frame, maxWidth: 101 }, 'width', 44, 0, 6).guideX).toBeUndefined()
    const close: TransformFrame = { ...frame, guides: [{ id: 1, axis: 'x', at: 45 }] }
    expect(transform(close, 'move', -29, 0, 6).guideX).toBe(40)
  })

  it('拉出、逃逸取消、键盘微调与删除只更新视图，滚动不改参考线数值', async () => {
    const props = viewportFixture()
    const wrapper = mount(CanvasRulers, { attachTo: document.body, props: { ...props, modelValue: [] } })
    capture(wrapper.get<HTMLElement>('.canvas-rulers').element)
    const rail = wrapper.get('.ruler-x')
    await rail.trigger('pointerdown', down)
    await rail.trigger('pointermove', { ...down, clientY: 230 })
    await rail.trigger('keydown', { key: 'Escape' })
    await rail.trigger('pointerup', { ...down, clientY: 230 })
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await rail.trigger('pointerdown', down)
    await rail.trigger('pointerup', { ...down, clientY: 230 })
    const guide = { id: 1, axis: 'y', at: 80 } as const
    expect(wrapper.emitted('update:modelValue')).toEqual([[[guide]]])
    await wrapper.setProps({ modelValue: [guide] })
    props.sheet.getBoundingClientRect = () => new DOMRect(-100, 80, 1350, 900)
    props.viewport.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get<HTMLElement>('.guide-y').element.style.top).toBe('120px')
    await wrapper.get('.guide-tab').trigger('keydown', { key: 'ArrowUp', shiftKey: true })
    await wrapper.get('.guide-tab').trigger('keydown', { key: 'Delete' })
    expect(wrapper.emitted('update:modelValue')?.slice(1)).toEqual([[[{ ...guide, at: 70 }]], [[]]])
  })
})

describe('纸张测距', () => {
  it('面板淡出期间测量面可以立即退出，其他弹层获焦时不抢 Escape', async () => {
    const { sheet, zoom } = viewportFixture()
    const panel = document.createElement('div')
    panel.className = 'canvas-options'
    panel.dataset.canvasKeyScope = ''
    panel.tabIndex = -1
    document.body.append(panel)
    const wrapper = mount(CanvasMeasure, { attachTo: document.body, props: { sheet, zoom } })
    await nextTick()
    const escape = () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true,
    }))
    panel.focus()
    escape()
    expect(wrapper.emitted('close')).toBeUndefined()
    sheet.querySelector<HTMLElement>('.measure-pad')!.focus()
    escape()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('图层测量取重叠投影的中点，包含时量最近内侧，缩放和滚动不会计入距离', () => {
    const paper = new DOMRect(-140, 40, 750, 500)
    const a = new DOMRect(-80, 55, 300, 75)
    const b = new DOMRect(-20, 160, 180, 120)
    const pair = layerDistance(paper, a, b, 1.5)
    expect(pair).toEqual({ start: { x: 140, y: 60 }, end: { x: 140, y: 80 } })
    expect(layerDistance(paper, paper, a, 1.5)).toEqual({ start: { x: 0, y: 0 }, end: { x: 40, y: 10 } })
  })

  it('不依赖拖动方向；滚动后使用末次坐标，取消清理当前读数', async () => {
    expect(distance({ x: 10, y: 12 }, { x: 0, y: 2 })).toEqual({ dx: 10, dy: 10, length: 14.1 })
    const { sheet, zoom } = viewportFixture()
    const wrapper = mount(CanvasMeasure, { attachTo: document.body, props: { sheet, zoom } })
    const pad = sheet.querySelector<HTMLElement>('.measure-pad')!
    capture(pad)
    pad.dispatchEvent(new PointerEvent('pointerdown', { ...down, clientY: 140 }))
    sheet.getBoundingClientRect = () => new DOMRect(-130, 110, 1350, 900)
    pad.dispatchEvent(new PointerEvent('pointerup', { ...down, clientX: 115, clientY: 200 }))
    await nextTick()
    expect(wrapper.text()).toContain('横 30 · 纵 40 · 距离 50 px')
    pad.dispatchEvent(new PointerEvent('pointerdown', down))
    pad.dispatchEvent(new PointerEvent('pointercancel', down))
    await nextTick()
    expect(wrapper.text()).toBe('距离测量')
  })
})
