// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CanvasSurface from './CanvasSurface.vue'
import Site from '../visitor/Site.vue'
import { makeNode } from './engine'
import { makeInstance } from './instances'
import type { DesignNode } from './model'
import type { NodeMotion } from './motion'
import { playTimeline } from './motionRuntime'

const motion: NodeMotion = {
  trigger: 'enter',
  clips: [
    { effect: 'rise', duration: 300, delay: 100, easing: 'ease-out' },
    { effect: 'pulse', duration: 500, delay: 100, easing: 'linear' },
  ],
  transition: { effect: 'grow', easing: 'linear', duration: 250 },
}
const cancel = vi.fn()
const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => ({
  cancel, playState: 'finished',
}))

function canvas(nodes: DesignNode[], preview = true) {
  return mount(CanvasSurface, {
    attachTo: document.body,
    props: {
      page: { id: 'home', name: '首页', nodes },
      selectedId: null, device: 'desktop', assets: {}, preview,
      sources: new Map(nodes.filter((node) => node.reusable).map((node) => [node.id, node])),
    },
  })
}

enableAutoUnmount(afterEach)
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true })
})
afterEach(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, 'animate', original)
  else Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  delete document.documentElement.dataset.motion
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('作品播放', () => {
  it('交付站点 200 个滚动图层共用一个观察器，卸载后全部释放', () => {
    const observe = vi.fn()
    const unobserve = vi.fn()
    const disconnect = vi.fn()
    const create = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      constructor() { create() }
      observe = observe
      unobserve = unobserve
      disconnect = disconnect
    })
    const nodes: DesignNode[] = Array.from({ length: 200 }, () => ({
      ...makeNode('text'), motion: { ...motion, trigger: 'scroll' },
    }))
    nodes.push({ ...makeNode('heading'), motion })
    const wrapper = mount(Site, {
      attachTo: document.body,
      props: { site: { name: '访客站', builtins: [], design: {
        schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes }],
      } } },
    })
    expect(create).toHaveBeenCalledOnce()
    expect(observe).toHaveBeenCalledTimes(200)
    expect(animate).toHaveBeenCalledOnce()
    wrapper.unmount()
    expect(cancel).toHaveBeenCalledOnce()
    expect(unobserve).toHaveBeenCalledTimes(200)
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('多段共用一次原生动画，保留透明度和已有变换，浏览器缺少动画能力时静态显示', () => {
    const el = document.createElement('div')
    playTimeline(el, motion, 40)
    expect(animate).toHaveBeenCalledOnce()
    const [frames, options] = animate.mock.calls[0]
    expect(options).toEqual({ duration: 1000, fill: 'backwards' })
    expect(frames.map((item) => item.offset)).toEqual([0, 0.1, 0.4, 0.5, 0.75, 1])
    expect(frames[1]).toMatchObject({ translate: '0px 18px', opacity: 0 })
    expect(frames.at(-1)).toMatchObject({ opacity: 0.4, scale: '1' })
    expect(frames.some((item) => 'transform' in item)).toBe(false)
    Object.defineProperty(el, 'animate', { value: undefined })
    expect(playTimeline(el, motion)).toBeUndefined()
  })

  it('仅在访客态启动，实例各播放一次，切页复用同键节点时停止旧时间轴', async () => {
    const source = { ...makeNode('heading'), motion, reusable: true }
    const wrapper = canvas([source, makeInstance(source)], false)
    expect(animate).not.toHaveBeenCalled()
    await wrapper.setProps({ preview: true })
    expect(animate).toHaveBeenCalledTimes(2)
    await wrapper.setProps({ device: 'mobile' })
    expect(animate).toHaveBeenCalledTimes(2)
    await wrapper.setProps({ page: { id: 'other', name: '详情', nodes: [source] } })
    expect(cancel).toHaveBeenCalledTimes(2)
    expect(animate).toHaveBeenCalledTimes(3)
    await wrapper.setProps({ preview: false })
    expect(cancel).toHaveBeenCalledTimes(3)
  })

  it('初始隐藏和二次展开跟随祖先，获焦时立即取消入场', async () => {
    const box = { ...makeNode('section'), hidden: true, children: [{ ...makeNode('text'), motion }] }
    const wrapper = canvas([{ ...makeNode('button'), toggleTarget: box.id }, box])
    expect(animate).not.toHaveBeenCalled()
    const button = wrapper.get('button')
    await button.trigger('click')
    expect(animate).toHaveBeenCalledOnce()
    await wrapper.get('.yk-canvas-text').trigger('focusin')
    expect(cancel).toHaveBeenCalledOnce()
    await button.trigger('click')
    await button.trigger('click')
    expect(animate).toHaveBeenCalledTimes(2)
  })

  it('点按重播与按钮状态共存，禁用后不响应，单独配置点按也有键盘入口', async () => {
    const node: DesignNode = { ...makeNode('button'), motion: { ...motion, trigger: 'click' },
      mobile: { buttonMode: 'disabled' }, tablet: { buttonMode: 'toggle' } }
    const wrapper = canvas([node])
    const layer = wrapper.get<HTMLElement>('.yk-canvas-button')
    expect(layer.attributes('data-hover')).toBe('grow')
    expect(layer.element.style.getPropertyValue('--yk-state-time')).toBe('250ms')
    await wrapper.get('button').trigger('click')
    await wrapper.setProps({ device: 'tablet' })
    await wrapper.get('button').trigger('click')
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
    expect(animate).toHaveBeenCalledTimes(2)
    expect(cancel).toHaveBeenCalledOnce()
    await wrapper.setProps({ device: 'mobile' })
    await layer.trigger('click')
    expect(animate).toHaveBeenCalledTimes(2)
    expect(layer.attributes('data-transition')).toBeUndefined()
  })

  it('共用滚动观察器，一次触发即退订，重入才重播，卸载拒绝滞后通知', async () => {
    const observe = vi.fn()
    const unobserve = vi.fn()
    const disconnect = vi.fn()
    let deliver: (target: Element, isIntersecting: boolean) => void
    const observer = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      observe = observe
      unobserve = unobserve
      disconnect = disconnect
      constructor(callback: IntersectionObserverCallback) {
        observer()
        deliver = (target, isIntersecting) => callback(
          [{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
    })
    const wrapper = canvas([
      { ...makeNode('heading'), motion: { ...motion, trigger: 'scroll' } },
      { ...makeNode('text'), motion: { ...motion, trigger: 'reenter' } },
    ])
    const [once, repeat] = wrapper.findAll('.yk-canvas-node').map((layer) => layer.element)
    expect(observer).toHaveBeenCalledOnce()
    expect(observe).toHaveBeenCalledTimes(2)
    expect(animate).not.toHaveBeenCalled()
    deliver!(once, true)
    expect(unobserve).toHaveBeenCalledWith(once)
    deliver!(once, true)
    deliver!(repeat, true)
    deliver!(repeat, true)
    deliver!(repeat, false)
    deliver!(repeat, true)
    expect(animate).toHaveBeenCalledTimes(3)
    await wrapper.setProps({ preview: false })
    expect(disconnect).toHaveBeenCalledOnce()
    deliver!(repeat, false)
    deliver!(repeat, true)
    expect(animate).toHaveBeenCalledTimes(3)
  })

  it('双向进退场使用真实可见比例，跨门槛时在同一原生时钟反向，焦点与卸载释放', async () => {
    let ratio: (target: Element, value: number) => void
    vi.stubGlobal('IntersectionObserver', class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
      constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
        expect(options.threshold).toEqual([0, 0.25, 0.5])
        ratio = (target, value) => callback(
          [{ target, isIntersecting: value > 0, intersectionRatio: value } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver)
      }
    })
    const clock = { currentTime: 225, playbackRate: 1, play: vi.fn(), cancel, playState: 'running' }
    animate.mockReturnValueOnce(clock)
    const wrapper = canvas([{ ...makeNode('button'), motion: { ...motion, trigger: 'scroll-pair' } }])
    const layer = wrapper.get('.yk-canvas-button')
    const roll = (value: number) => ratio(layer.element, value)
    roll(0.49)
    expect(animate).not.toHaveBeenCalled()
    roll(0.5)
    roll(0.25)
    expect(clock.play).not.toHaveBeenCalled()
    roll(0.24)
    expect(clock.playbackRate).toBe(-1)
    roll(0.5)
    expect(clock.playbackRate).toBe(1)
    expect(clock.currentTime).toBe(225)
    expect(animate).toHaveBeenCalledOnce()
    await layer.trigger('focusin')
    expect(cancel).toHaveBeenCalledOnce()
    roll(0)
    wrapper.unmount()
    roll(1)
    expect(animate).toHaveBeenCalledOnce()
  })

  it('系统和工作台的减少动态效果均可在播放中切换，退出即释放', async () => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reduce = true
    vi.spyOn(media, 'matches', 'get').mockImplementation(() => reduce)
    vi.spyOn(window, 'matchMedia').mockReturnValue(media)
    const remove = vi.spyOn(media, 'removeEventListener')
    const wrapper = canvas([{ ...makeNode('heading'), motion: { ...motion, trigger: 'hover' } }])
    const el = wrapper.get('.yk-canvas-heading')
    await el.trigger('mouseenter')
    expect(animate).not.toHaveBeenCalled()
    reduce = false
    media.dispatchEvent(new Event('change'))
    await el.trigger('focusin')
    expect(animate).toHaveBeenCalledOnce()
    document.documentElement.dataset.motion = 'reduce'
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce())
    await el.trigger('mouseenter')
    expect(animate).toHaveBeenCalledOnce()
    await wrapper.setProps({ preview: false })
    expect(remove).toHaveBeenCalledWith('change', expect.any(Function))
  })
})
