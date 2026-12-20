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

it('复制保留延迟与缓动，副本独立且不突破八段；曲线切换只改当前片段', async () => {
  const view = await panel()
  const [first, second] = node.motion!.clips
  const copy = view.get('[aria-label="复制动效片段"]')
  await copy.trigger('click')
  const clips = [first, { ...first }, second]
  expect(view.emitted('patch')).toEqual([[{ motion: { trigger: 'enter', clips } }, undefined]])
  const [patch] = view.emitted<[Pick<DesignNode, 'motion'>]>('patch')![0]
  expect(patch.motion!.clips[0]).not.toBe(patch.motion!.clips[1])
  await view.setProps({ node: { ...node, ...patch } })
  expect(view.findAll('.motion-curve')).toHaveLength(4)
  await view.get('.motion-curve[aria-pressed="true"]').trigger('click')
  await view.get('.motion-curve[aria-label="加速"]').trigger('click')
  expect(view.emitted('patch')?.[1]).toEqual([{
    motion: { trigger: 'enter', clips: [first, { ...first, easing: 'ease-in' }, second] },
  }, undefined])
  await view.setProps({ node: { ...node, motion: { trigger: 'enter', clips: Array(8).fill(first) } } })
  expect(copy.attributes('disabled')).toBeDefined()
  await copy.trigger('click')
  expect(view.emitted('patch')).toHaveLength(2)
})

it('起止帧可点选，第二段的对齐按上一段终点换算，过短、同值与重叠不可写入', async () => {
  const view = await panel()
  const lane = view.findAll('.motion-lane')[1].element
  capture(lane)
  const ruler = view.get('.motion-ruler')
  capture(ruler.element)
  const start = view.get('[aria-label="起始帧对齐播放头"]')
  const end = view.get('[aria-label="结束帧对齐播放头"]')
  for (const [selector, ms] of [['.motion-grip', '1000'], ['.motion-start', '600']]) {
    await pointer(view.findAll(selector)[1].element, 'pointerdown', 100)
    await pointer(lane, 'pointerup', 100)
    expect(ruler.attributes('aria-valuenow')).toBe(ms)
  }
  expect(start.attributes('disabled')).toBeDefined()
  await ruler.trigger('keydown', { key: 'Home' })
  expect(start.attributes('disabled')).toBeDefined()
  expect(end.attributes('disabled')).toBeDefined()
  await pointer(ruler.element, 'pointerdown', 145)
  await pointer(ruler.element, 'pointerup', 145)
  expect(end.attributes('disabled')).toBeDefined()
  expect(view.emitted('patch')).toBeUndefined()
  await start.trigger('click')
  const [first, second] = node.motion!.clips
  expect(view.emitted('patch')).toEqual([[{
    motion: { trigger: 'enter', clips: [first, { ...second, delay: 175 }] },
  }, undefined]])
})

it('拖动尾帧吸附暂停位置；取消保留原帧，松手只提交一次，减少动态效果时仍可手动拉伸', async () => {
  const view = await panel()
  const lane = view.get('.motion-lane').element
  const { read } = capture(lane)
  const ruler = view.get('.motion-ruler')
  capture(ruler.element)
  await pointer(ruler.element, 'pointerdown', 90)
  await pointer(ruler.element, 'pointerup', 90)
  const grip = view.get('.motion-grip').element
  await pointer(grip, 'pointerdown', 110)
  await pointer(lane, 'pointermove', 92)
  expect(view.get('.motion-range').text()).toContain('已吸附')
  await pointer(lane, 'pointercancel', 92)
  expect(ruler.attributes('aria-valuenow')).toBe('400')
  expect(view.emitted('patch')).toBeUndefined()
  await pointer(grip, 'pointerdown', 110)
  await pointer(lane, 'pointerup', 92)
  expect(read).toHaveBeenCalledTimes(2)
  expect(view.emitted('patch')?.[0]).toMatchObject([
    { motion: { clips: [{ duration: 300 }, node.motion!.clips[1]] } }, undefined,
  ])
  document.documentElement.dataset.motion = 'reduce'
  await vi.waitFor(() => expect(ruler.attributes('aria-disabled')).toBe('true'))
  expect(view.get('[aria-label="定位到结束帧"]').attributes('disabled')).toBeDefined()
  await pointer(grip, 'pointerdown', 110)
  await pointer(lane, 'pointerup', 92)
  expect(view.emitted('patch')?.[1]).toMatchObject([
    { motion: { clips: [{ duration: 310 }, node.motion!.clips[1]] } }, undefined,
  ])
})

it('播放中临时缩短片段再取消，按原时间轴恢复末段进度，不重建动画', async () => {
  const view = await panel()
  const lane = view.get('.motion-lane').element
  capture(lane)
  await view.get('[aria-label="重播动效"]').trigger('click')
  const demo = animate.mock.results[0].value
  demo.currentTime = 950
  await pointer(view.get('.motion-grip').element, 'pointerdown', 110)
  await pointer(lane, 'pointermove', 50)
  expect(demo.playState).toBe('paused')
  await pointer(lane, 'pointercancel', 50)
  expect(demo.playState).toBe('running')
  expect(demo.currentTime).toBe(950)
  expect(animate).toHaveBeenCalledOnce()
  expect(view.emitted('patch')).toBeUndefined()
})

it('滚入预演不重复触发进行中的试播，切换规则、重置和减少动态效果均清理状态', async () => {
  const view = await panel()
  const setTrigger = (trigger: 'scroll' | 'reenter') =>
    view.setProps({ node: { ...node, motion: { ...node.motion!, trigger } } })
  await setTrigger('scroll')
  const viewport = view.get('.motion-scroll-window')
  async function roll() {
    for (const top of [0, 1, 20]) {
      viewport.element.scrollTop = top
      await viewport.trigger('scroll')
    }
  }
  await roll()
  await view.get('[aria-label="停止播放"]').trigger('click')
  await roll()
  expect(animate).toHaveBeenCalledOnce()
  await setTrigger('reenter')
  await roll()
  await roll()
  expect(animate).toHaveBeenCalledTimes(2)
  await view.get('[aria-label="停止播放"]').trigger('click')
  await roll()
  expect(view.get('.motion-scroll-count').text()).toBe('触发 2 次')
  await view.get('[aria-label="重置滚入预演"]').trigger('click')
  expect(view.get('.motion-scroll-count').text()).toBe('触发 0 次')
  document.documentElement.dataset.motion = 'reduce'
  await vi.waitFor(() => expect(viewport.attributes('aria-disabled')).toBe('true'))
  await roll()
  expect(animate).toHaveBeenCalledTimes(3)
  expect(view.emitted('patch')).toBeUndefined()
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
