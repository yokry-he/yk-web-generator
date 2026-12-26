// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import CanvasMeasure from './CanvasMeasure.vue'
import { selectionIntervals } from './selectionMeasure'
import { useLayerDistance } from './useLayerDistance'

enableAutoUnmount(afterEach)
afterEach(() => document.body.replaceChildren())

function fixture(scale: number) {
  const sheet = document.createElement('div')
  const viewport = document.createElement('div')
  document.body.append(viewport)
  viewport.append(sheet)
  viewport.getBoundingClientRect = () => new DOMRect(0, 0, 420, 360)
  const left = scale < 0.5 ? 10 : -85
  sheet.getBoundingClientRect = () => new DOMRect(left, 30, 600 * scale, 500 * scale)
  function add(x: number, cls = '') {
    const el = document.createElement('div')
    el.className = 'yk-canvas-node ' + cls
    el.getBoundingClientRect = vi.fn(() => new DOMRect(left + x * scale, 30 + 80 * scale, 60 * scale, 40 * scale))
    sheet.append(el)
    return el
  }
  const first = add(100, 'yk-canvas-selected')
  const second = add(20, 'yk-canvas-additional')
  add(180, 'yk-canvas-additional')
  add(440, 'yk-canvas-additional').hidden = true
  return { sheet, first, second, add }
}

it.each([5, 75, 125, 200])('缩放百分比 %i：按空间顺序量可见选区，键盘起点切换回两点读数', async zoom => {
  const { sheet } = fixture(zoom / 100)
  const wrapper = mount(CanvasMeasure, { attachTo: document.body, props: { sheet, zoom } })
  await nextTick()
  expect(wrapper.text()).toContain('选区 3 层 · 220 × 40 px')
  expect(wrapper.text()).toContain('横向等距 20 px · 顶对齐')
  expect(sheet.querySelectorAll('.smart-gap-equal')).toHaveLength(2)
  expect(sheet.querySelector<HTMLElement>('.smart-gap')!.style.width).toBe(20 * zoom / 100 + 'px')
  const key = (key: string) => sheet.querySelector('.measure-pad')!.dispatchEvent(new KeyboardEvent('keydown', { key }))
  key('Enter')
  key('ArrowRight')
  key('Enter')
  await nextTick()
  expect(wrapper.text()).toBe('横 1 · 纵 0 · 距离 1 px')
  expect(sheet.querySelector('.smart-gap')).toBeNull()
})

it.each([
  [new DOMRect(30, 20, 40, 20), '横 30 · 纵 40 · 距离 50 px'],
  [new DOMRect(90, 65, 120, 90), '横 10 · 纵 15 · 距离 18 px'],
] as const)('双选斜向或包含，显示两层距离：%o', async (box, expected) => {
  const { sheet, second } = fixture(1)
  sheet.children[2].remove()
  const paper = sheet.getBoundingClientRect()
  second.getBoundingClientRect = () => new DOMRect(paper.left + box.left, paper.top + box.top, box.width, box.height)
  const wrapper = mount(CanvasMeasure, { attachTo: document.body, props: { sheet, zoom: 100 } })
  await nextTick()
  expect(wrapper.text()).toContain(expected)
  if (box.width > 60) expect(wrapper.get('.measure-detail').text()).toBe('内边距')
  expect(sheet.querySelector('.smart-gap')).toBeNull()
})

it('Alt 从整组选区外框测距，跳过组员，换参照时复用布局，缩放后清除', async () => {
  const { sheet, first, second, add } = fixture(0.75)
  const target = add(280)
  const other = add(300)
  const zoom = shallowRef(75)
  let comparison!: ReturnType<typeof useLayerDistance>
  const selected = ['a', 'b', 'c']
  mount({
    setup() {
      comparison = useLayerDistance(shallowRef(sheet), zoom, () => selected)
      return () => null
    },
  })
  await nextTick()
  const hover = (el: HTMLElement) => el.dispatchEvent(new PointerEvent('pointermove', { altKey: true, bubbles: true }))
  hover(second)
  expect(comparison.value).toBeUndefined()
  hover(target)
  expect(comparison.value).toMatchObject({ count: 3, start: { x: 240, y: 100 }, end: { x: 280, y: 100 }, detail: '顶对齐' })
  hover(other)
  hover(other)
  expect(comparison.value?.end.x).toBe(300)
  expect(first.getBoundingClientRect).toHaveBeenCalledOnce()
  expect(other.getBoundingClientRect).toHaveBeenCalledOnce()
  zoom.value = 100
  await nextTick()
  expect(comparison.value).toBeUndefined()
})

it('非等距列显示范围，重叠或多排不产生伪间距，千层选区限制标记数量', () => {
  const box = (y: number, x = 10) => new DOMRect(x, y, 20, 40)
  expect(selectionIntervals([box(130), box(0), box(50.5)]).detail).toBe('纵向间距 10.5–39.5 px · 左对齐')
  expect(selectionIntervals([box(0), box(10)])).toEqual({ gaps: [], detail: '外框重叠 · 左对齐' })
  expect(selectionIntervals([box(0), box(50), box(50, 60)])).toEqual({ gaps: [], detail: '' })
  expect(selectionIntervals(Array.from({ length: 1000 }, (_, i) => box(i * 48))))
    .toEqual({ gaps: [], detail: '纵向等距 8 px · 左对齐' })
})
