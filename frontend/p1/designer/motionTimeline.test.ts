// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import MotionPanel from './MotionPanel.vue'
import { makeNode } from './engine'
import type { DesignNode } from './model'
import { pauseTimeline } from './motionRuntime'

const node: DesignNode = {
  ...makeNode('heading'),
  motion: {
    trigger: 'enter',
    clips: [
      { effect: 'fade', delay: 100, duration: 400, easing: 'linear' },
      { effect: 'pulse', delay: 100, duration: 400, easing: 'ease-out' },
    ],
  },
}
function animation() {
  return {
    currentTime: 0, playState: 'running', cancel: vi.fn(), onfinish: null,
    pause: vi.fn(function (this: Animation) { Object.assign(this, { playState: 'paused' }) }),
    play: vi.fn(function (this: Animation) { Object.assign(this, { playState: 'running' }) }),
  } as unknown as Animation
}
const animate = vi.fn(animation)
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
enableAutoUnmount(afterEach)
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true })
})
afterEach(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, 'animate', original)
  else Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  document.body.replaceChildren()
  delete document.documentElement.dataset.motion
})

async function panel() {
  const view = mount(MotionPanel, { attachTo: document.body, props: { node, device: 'desktop' } })
  await view.get('.motion-toggle').trigger('click')
  return view
}
function capture(el: Element) {
  const read = vi.fn(() => ({ left: 10, width: 200 }))
  const release = vi.fn()
  Object.assign(el, {
    getBoundingClientRect: read, setPointerCapture: vi.fn(),
    hasPointerCapture: () => true, releasePointerCapture: release,
  })
  return { read, release }
}
async function pointer(el: Element, type: string, x: number, pointerId = 3) {
  el.dispatchEvent(new PointerEvent(type, { pointerId, clientX: x, isPrimary: true, button: 0, bubbles: true }))
  await nextTick()
}

it('移动与拉伸按按下刻度计算，后段顺延，每次抬起只提交一个无合并键的补丁', async () => {
  const view = await panel()
  const lane = view.get('.motion-lane').element
  const { read, release } = capture(lane)
  await pointer(view.get('.motion-bar').element, 'pointerdown', 60)
  await pointer(lane, 'pointermove', 65)
  await pointer(lane, 'pointermove', 80)
  await pointer(lane, 'pointerup', 0, 4)
  expect(view.emitted('patch')).toBeUndefined()
  expect(view.get('.motion-range').text()).toContain('200 – 600 ms')
  expect(view.findAll('.motion-track')[1].attributes('aria-label')).toContain('700 至 1100')
  await pointer(lane, 'pointerup', 90)
  expect(read).toHaveBeenCalledOnce()
  expect(release).toHaveBeenCalledWith(3)
  const [first, second] = node.motion!.clips
  expect(view.emitted('patch')).toEqual([[{
    motion: { trigger: 'enter', clips: [{ ...first, delay: 250 }, second] },
  }, undefined]])
  await pointer(view.get('.motion-grip').element, 'pointerdown', 160)
  await pointer(lane, 'pointerup', -100)
  expect(view.emitted('patch')?.[1]).toEqual([{
    motion: { trigger: 'enter', clips: [{ ...first, duration: 80 }, second] },
  }, undefined])
  expect(first).toMatchObject({ delay: 100, duration: 400 })
})

it.each(['Escape', 'pointercancel', 'lostpointercapture', 'blur', '切换节点'])('%s 丢弃拖动，不接收滞后抬起', async (reason) => {
  const view = await panel()
  const lane = view.get('.motion-lane').element
  capture(lane)
  await pointer(lane, 'pointerdown', 20)
  await pointer(lane, 'pointermove', 1000)
  expect(view.get('.motion-range').text()).toContain('延迟 2000 ms')
  if (reason === '切换节点') await view.setProps({ node: { ...node, id: 'next' } })
  else if (reason === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  else if (reason === 'blur') window.dispatchEvent(new Event('blur'))
  else await pointer(lane, reason, 1000)
  await pointer(lane, 'pointerup', 1000)
  expect(view.emitted('patch')).toBeUndefined()
  expect(view.get('.motion-range').text()).toContain('100 – 500 ms')
})

it('暂停按小样时钟统一到整数毫秒，重复定位不重复请求暂停', () => {
  const group = [animation(), animation()]
  group[0].currentTime = 250.8
  expect(pauseTimeline(group, 1000)).toBe(251)
  expect(group.map(item => item.currentTime)).toEqual([251, 251])
  expect(pauseTimeline(group, 1000, -1)).toBe(0)
  expect(pauseTimeline(group, 1000, 1100)).toBe(1000)
  for (const item of group) expect(item.pause).toHaveBeenCalledOnce()
})

it('拖动复用动画，取消还原暂停帧，减少动态效果清理并禁用试播但保留时间编辑', async () => {
  const layer = document.createElement('div')
  layer.className = 'yk-canvas-selected'
  layer.dataset.nodeId = node.id
  document.body.append(layer)
  const view = await panel()
  const ruler = view.get('.motion-ruler')
  capture(ruler.element)
  await ruler.trigger('keydown', { key: 'PageUp' })
  await ruler.trigger('keydown', { key: 'ArrowRight' })
  await pointer(ruler.element, 'pointerdown', 80)
  await pointer(ruler.element, 'pointermove', 170)
  expect(ruler.attributes('aria-valuenow')).toBe('800')
  expect(animate).toHaveBeenCalledTimes(2)
  await pointer(ruler.element, 'pointercancel', 170)
  expect(ruler.attributes('aria-valuenow')).toBe('101')
  for (const item of animate.mock.results) expect(item.value.currentTime).toBe(101)
  document.documentElement.dataset.motion = 'reduce'
  await vi.waitFor(() => expect(ruler.attributes('aria-disabled')).toBe('true'))
  expect(ruler.attributes('aria-valuenow')).toBe('0')
  for (const item of animate.mock.results) expect(item.value.cancel).toHaveBeenCalledOnce()
  await pointer(ruler.element, 'pointerdown', 100)
  expect(animate).toHaveBeenCalledTimes(2)
  expect(view.emitted('patch')).toBeUndefined()
  await view.get('.motion-track').trigger('keydown', { key: 'ArrowRight', shiftKey: true })
  expect(view.emitted('patch')?.[0]).toMatchObject([
    { motion: { clips: [{ duration: 410 }, node.motion!.clips[1]] } }, node.id + ':motion:0:duration',
  ])
})
