import type { InjectionKey, ObjectDirective } from 'vue'
import { timeline, type MotionClip, type NodeMotion } from './motion'

const resting = { translate: '0px 0px', scale: '1' }
export const motionVisibleKey: InjectionKey<() => boolean> = Symbol('motionVisible')

// 位移与缩放使用独立属性，不覆盖悬停样式的 transform。除首段入场外，都从原位出发并回到原位。
export function playTimeline(el: HTMLElement, motion: NodeMotion, opacity = 100) {
  if (!el.animate || !motion.clips.length) return
  const { tracks, total } = timeline(motion.clips)
  const base = { ...resting, opacity: opacity / 100 }
  const accent: Record<MotionClip['effect'], Keyframe> = {
    fade: { opacity: base.opacity * 0.45 },
    rise: { translate: '0px -12px' },
    slide: { translate: '-12px 0px' },
    zoom: { scale: '0.94' },
    pulse: { scale: '1.045' },
    float: { translate: '0px -6px' },
  }
  const frames: Keyframe[] = []
  for (const { start, end, clip } of tracks) {
    const { effect, easing, duration } = clip
    const entrance = !frames.length && motion.trigger !== 'hover' && motion.trigger !== 'click' &&
      effect !== 'pulse' && effect !== 'float'
    const offset = start / total
    if (entrance) {
      const from = { ...base, opacity: 0 }
      if (effect === 'rise') from.translate = '0px 18px'
      if (effect === 'slide') from.translate = '-20px 0px'
      if (effect === 'zoom') from.scale = '0.94'
      frames.push({ ...from, offset: 0 }, { ...from, offset, easing })
    } else {
      frames.push(
        { ...base, offset, easing },
        { ...base, ...accent[effect], offset: (start + duration / 2) / total, easing },
      )
    }
    frames.push({ ...base, offset: end / total })
  }
  return el.animate(frames, { duration: total, fill: 'backwards' })
}

// 同步冻结小样与画布。只暂停会等到下一帧才生效，显式写入时间才能精确停在同一毫秒。
export function pauseTimeline(animations: Animation[], total: number, at = Number(animations[0]?.currentTime)) {
  const ms = Math.max(0, Math.min(total, Math.round(at) || 0))
  for (const animation of animations) {
    if (animation.playState !== 'paused') animation.pause()
    animation.currentTime = ms
  }
  return ms
}

// 一个页面共用一份系统与工作台偏好监听；仅在存在订阅者时持有浏览器资源。
const listeners = new Set<(reduced: boolean) => void>()
let preference: MediaQueryList | undefined
let rootObserver: MutationObserver | undefined

function reduced() {
  return !!preference?.matches || document.documentElement.dataset.motion === 'reduce'
}

function notify() {
  const value = reduced()
  listeners.forEach((listener) => listener(value))
}

export function observePreference(listener: (reduced: boolean) => void) {
  if (!listeners.size) {
    preference = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    preference?.addEventListener('change', notify)
    rootObserver = new MutationObserver(notify)
    rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
  }
  listeners.add(listener)
  listener(reduced())
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    preference?.removeEventListener('change', notify)
    preference = undefined
    rootObserver?.disconnect()
    rootObserver = undefined
  }
}

const targets = new Map<Element, (inside: boolean) => void>()
let viewport: IntersectionObserver | undefined

function observeViewport(el: HTMLElement, repeat: boolean, play: () => void) {
  if (typeof IntersectionObserver === 'undefined') {
    play()
    return
  }
  viewport ??= new IntersectionObserver((entries, observer) => {
    if (observer !== viewport) return
    for (const entry of entries) targets.get(entry.target)?.(entry.isIntersecting)
  })
  function stop() {
    if (!targets.delete(el)) return
    viewport?.unobserve(el)
    if (!targets.size) {
      viewport?.disconnect()
      viewport = undefined
    }
  }
  let previous = false
  targets.set(el, (inside) => {
    if (inside && !previous) {
      if (!repeat) stop()
      play()
    }
    previous = inside
  })
  viewport.observe(el)
  return stop
}

interface Playback {
  motion: NodeMotion
  page: string
  opacity?: number
}

function bindPlayback(el: HTMLElement, { motion, opacity }: Playback) {
  let animation: Animation | undefined
  let stopWatching: (() => void) | undefined
  let enabled = false
  const play = () => {
    animation?.cancel()
    animation = playTimeline(el, motion, opacity)
    if (animation) {
      animation.onfinish = (event) => {
        if (animation === event.target) animation = undefined
      }
    }
  }
  const cancel = () => {
    animation?.cancel()
    animation = undefined
  }
  function focus(event: FocusEvent) {
    if (!(event.relatedTarget instanceof Node && el.contains(event.relatedTarget))) play()
  }
  function stop() {
    enabled = false
    stopWatching?.()
    stopWatching = undefined
    el.removeEventListener('mouseenter', play)
    el.removeEventListener('focusin', focus)
    el.removeEventListener('focusin', cancel)
    el.removeEventListener('click', play, true)
    cancel()
  }
  const unsubscribe = observePreference((reduce) => {
    if (reduce) {
      if (enabled) stop()
      return
    }
    if (enabled) return
    enabled = true
    if (motion.trigger === 'hover') {
      el.addEventListener('mouseenter', play)
      el.addEventListener('focusin', focus)
    } else if (motion.trigger === 'click') {
      // 捕获真实按钮和链接的原生点击（含键盘激活），不阻断既有流程。
      el.addEventListener('click', play, true)
    } else {
      // 焦点不能停留在延迟入场的透明控件中。
      el.addEventListener('focusin', cancel)
      if (motion.trigger === 'enter') play()
      else stopWatching = observeViewport(el, motion.trigger === 'reenter', () => {
        // 位移动画本身可能短暂跨出视口，避免反复触发同一段入场。
        if (!el.matches(':focus-within') && animation?.playState !== 'running') play()
      })
    }
  })
  return () => {
    unsubscribe()
    stop()
  }
}

const bindings = new WeakMap<HTMLElement, () => void>()
function release(el: HTMLElement) {
  bindings.get(el)?.()
  bindings.delete(el)
}

// 指令只在有时间轴且处于访客态时创建播放资源，普通图层无需单独的 watch。
export const vMotion: ObjectDirective<HTMLElement, Playback | undefined> = {
  mounted(el, { value }) {
    if (value) bindings.set(el, bindPlayback(el, value))
  },
  updated(el, { value, oldValue }) {
    if (value?.motion === oldValue?.motion && value?.page === oldValue?.page &&
      value?.opacity === oldValue?.opacity) return
    release(el)
    if (value) bindings.set(el, bindPlayback(el, value))
  },
  beforeUnmount: release,
}
