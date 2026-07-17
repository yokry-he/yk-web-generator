// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createPersonalEffectRegistry } from '../registry'
import {
  createWebGLController,
  resolveWebGLBudget,
  type WebGLEffectScene,
} from './controller'
import { createWebGLResourceTracker } from './resources'
import type { EffectControllerContext, EffectEnvironment } from '../types'

interface FakeEnvironment extends EffectEnvironment {
  intersection(isIntersecting: boolean): void
  flushFrame(timestamp?: number): void
  flushCancelledFrame(timestamp?: number): void
  pendingFrames(): number
  listenerBalance(): number
  cancelledFrames(): number
}

function fakeEnvironment(): FakeEnvironment {
  let intersectionCallback: IntersectionObserverCallback = () => undefined
  let nextFrame = 1
  const frames = new Map<number, FrameRequestCallback>()
  const cancelled: FrameRequestCallback[] = []
  let listeners = 0
  let cancelCalls = 0
  class FakeObserver {
    constructor(callback: IntersectionObserverCallback) { intersectionCallback = callback }
    observe = vi.fn()
    disconnect = vi.fn()
  }
  return {
    IntersectionObserver: FakeObserver,
    requestAnimationFrame(callback) {
      const handle = nextFrame++
      frames.set(handle, callback)
      return handle
    },
    cancelAnimationFrame(handle) {
      cancelCalls += 1
      const callback = frames.get(handle)
      if (callback) cancelled.push(callback)
      frames.delete(handle)
    },
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    addEventListener(target, type, listener, options) {
      target.addEventListener(type, listener, options)
      listeners += 1
    },
    removeEventListener(target, type, listener, options) {
      target.removeEventListener(type, listener, options)
      listeners -= 1
    },
    intersection(isIntersecting) {
      intersectionCallback([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
    },
    flushFrame(timestamp = 16) {
      const pending = [...frames.values()]
      frames.clear()
      for (const callback of pending) callback(timestamp)
    },
    flushCancelledFrame(timestamp = 16) { cancelled.shift()?.(timestamp) },
    pendingFrames: () => frames.size,
    listenerBalance: () => listeners,
    cancelledFrames: () => cancelCalls,
  }
}

function context(environment = fakeEnvironment()): EffectControllerContext & { environment: FakeEnvironment } {
  return { environment }
}

function sizedRoot(width = 960, height = 540): HTMLElement {
  const root = document.createElement('section')
  root.setAttribute('data-static-fallback', '')
  root.getBoundingClientRect = () => ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON() {} })
  document.body.append(root)
  return root
}

function fakeDisposable(): { dispose: ReturnType<typeof vi.fn<() => void>> }
function fakeDisposable(method: 'dispose'): { dispose: ReturnType<typeof vi.fn<() => void>> }
function fakeDisposable(method: 'close'): { close: ReturnType<typeof vi.fn<() => void>> }
function fakeDisposable(method: 'disconnect'): { disconnect: ReturnType<typeof vi.fn<() => void>> }
function fakeDisposable(method: 'dispose' | 'close' | 'disconnect' = 'dispose') {
  return { [method]: vi.fn<() => void>() }
}

afterEach(() => document.body.replaceChildren())

describe('WebGL resource ownership', () => {
  it('deduplicates shared resources and attempts every cleanup exactly once', () => {
    const tracker = createWebGLResourceTracker()
    const geometry = fakeDisposable()
    const texture = fakeDisposable()
    const materialA = { dispose: vi.fn(), map: texture }
    const materialB = { dispose: vi.fn(), normalMap: texture }
    const target = fakeDisposable()
    const bitmap = fakeDisposable('close')
    const controls = fakeDisposable()
    const renderer = fakeDisposable()
    const observer = fakeDisposable('disconnect')
    const removeListener = vi.fn()
    const cancelFrame = vi.fn()

    tracker.ownGeometry(geometry)
    tracker.ownGeometry(geometry)
    tracker.ownMaterial([materialA, materialB, materialA])
    tracker.ownTexture(texture)
    tracker.ownRenderTarget(target)
    tracker.ownImageBitmap(bitmap)
    tracker.ownControls(controls)
    tracker.ownRenderer(renderer)
    tracker.ownObserver(observer)
    tracker.ownListener(removeListener)
    tracker.ownAnimationFrame(42, cancelFrame)
    tracker.dispose()
    tracker.dispose()

    expect(geometry.dispose).toHaveBeenCalledOnce()
    expect(materialA.dispose).toHaveBeenCalledOnce()
    expect(materialB.dispose).toHaveBeenCalledOnce()
    expect(texture.dispose).toHaveBeenCalledOnce()
    expect(target.dispose).toHaveBeenCalledOnce()
    expect(bitmap.close).toHaveBeenCalledOnce()
    expect(controls.dispose).toHaveBeenCalledOnce()
    expect(renderer.dispose).toHaveBeenCalledOnce()
    expect(observer.disconnect).toHaveBeenCalledOnce()
    expect(removeListener).toHaveBeenCalledOnce()
    expect(cancelFrame).toHaveBeenCalledOnce()
  })

  it('continues after disposal exceptions and reports them after best-effort cleanup', () => {
    const tracker = createWebGLResourceTracker()
    const broken = { dispose: vi.fn(() => { throw new Error('geometry cleanup failed') }) }
    const renderer = fakeDisposable()
    tracker.ownGeometry(broken)
    tracker.ownRenderer(renderer)
    expect(() => tracker.dispose()).toThrowError(/geometry cleanup failed/)
    expect(renderer.dispose).toHaveBeenCalledOnce()
    expect(() => tracker.dispose()).not.toThrow()
  })
})

describe('WebGL controller lifecycle', () => {
  it('pauses for visibility and viewport, resumes only when both allow it, and guards queued RAF callbacks', () => {
    const ctx = context()
    const render = vi.fn()
    const controller = createWebGLController(ctx, () => ({ render } satisfies WebGLEffectScene))
    const root = sizedRoot()
    controller.mount(root)
    expect(controller.state).toBe('mounted')
    expect(ctx.environment.pendingFrames()).toBe(1)

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(controller.state).toBe('paused')
    expect(ctx.environment.pendingFrames()).toBe(0)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(ctx.environment.pendingFrames()).toBe(1)
    ctx.environment.flushCancelledFrame()
    expect(render).not.toHaveBeenCalled()
    expect(ctx.environment.pendingFrames()).toBe(1)

    ctx.environment.intersection(false)
    expect(controller.state).toBe('paused')
    ctx.environment.intersection(true)
    expect(controller.state).toBe('mounted')
    ctx.environment.flushFrame()
    expect(render).toHaveBeenCalledOnce()
    controller.dispose()
    expect(ctx.environment.listenerBalance()).toBe(0)
  })

  it('handles hostile mount, pause, double mount/dispose, and never removes a caller canvas', () => {
    const ctx = context()
    const root = sizedRoot()
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = root.getBoundingClientRect
    root.append(canvas)
    const resource = fakeDisposable()
    const controller = createWebGLController(ctx, ({ resources }) => {
      resources.ownGeometry(resource)
      return { pause: () => { throw new Error('pause failed') } }
    })
    controller.mount(canvas)
    controller.mount(canvas)
    expect(() => controller.pause()).toThrowError(/pause failed/)
    expect(controller.state).toBe('disposed')
    expect(resource.dispose).toHaveBeenCalledOnce()
    expect(canvas.isConnected).toBe(true)
    controller.dispose()
    expect(resource.dispose).toHaveBeenCalledOnce()

    const failedResource = fakeDisposable()
    const failed = createWebGLController(context(), ({ resources }) => {
      resources.ownGeometry(failedResource)
      throw new Error('shader compilation failed')
    })
    expect(() => failed.mount(sizedRoot())).not.toThrow()
    expect(failed.state).toBe('mounted')
    expect(failedResource.dispose).toHaveBeenCalledOnce()
  })

  it('falls back at zero size and recovers atomically after context restoration', () => {
    const setup = vi.fn(() => ({ render: vi.fn() }))
    const zero = createWebGLController(context(), setup)
    zero.mount(sizedRoot(0, 0))
    expect(setup).not.toHaveBeenCalled()
    expect(zero.state).toBe('mounted')

    const root = sizedRoot()
    const controller = createWebGLController(context(), setup)
    controller.mount(root)
    const canvas = root.querySelector('canvas')!
    const lost = new Event('webglcontextlost', { cancelable: true })
    canvas.dispatchEvent(lost)
    expect(lost.defaultPrevented).toBe(true)
    expect(controller.state).toBe('paused')
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(controller.state).toBe('mounted')
    expect(setup).toHaveBeenCalledTimes(2)
    controller.dispose()
  })

  it('atomically disposes a partially-created scene and cancels its owned frame once', () => {
    const failedSceneDispose = vi.fn()
    const failedResource = fakeDisposable()
    const failed = createWebGLController(context(), ({ resources }) => {
      resources.ownGeometry(failedResource)
      return {
        resize() { throw new Error('initial resize failed') },
        dispose: failedSceneDispose,
      }
    })
    failed.mount(sizedRoot())
    expect(failed.state).toBe('mounted')
    expect(failedSceneDispose).toHaveBeenCalledOnce()
    expect(failedResource.dispose).toHaveBeenCalledOnce()

    const ctx = context()
    const active = createWebGLController(ctx, () => ({ render: vi.fn() }))
    active.mount(sizedRoot())
    active.dispose()
    expect(ctx.environment.cancelledFrames()).toBe(1)
  })

  it('degrades render and resize failures to the static fallback with atomic cleanup', () => {
    const renderResource = fakeDisposable()
    const renderCtx = context()
    const renderController = createWebGLController(renderCtx, ({ resources }) => {
      resources.ownGeometry(renderResource)
      return { render() { throw new Error('shader render failed') } }
    })
    renderController.mount(sizedRoot())
    expect(() => renderCtx.environment.flushFrame()).not.toThrow()
    expect(renderResource.dispose).toHaveBeenCalledOnce()
    expect(renderController.state).toBe('mounted')
    expect(renderCtx.environment.pendingFrames()).toBe(0)

    const resizeResource = fakeDisposable()
    const resizeController = createWebGLController(context(), ({ resources }) => {
      resources.ownGeometry(resizeResource)
      let calls = 0
      return { resize() { if (++calls > 1) throw new Error('resize failed') } }
    })
    resizeController.mount(sizedRoot())
    expect(() => resizeController.resize()).not.toThrow()
    expect(resizeResource.dispose).toHaveBeenCalledOnce()
    expect(resizeController.state).toBe('mounted')
  })

  it('caps DPR and particle density by viewport and performance tier', () => {
    expect(resolveWebGLBudget({ width: 480, devicePixelRatio: 3, performanceTier: 1 })).toEqual({ dpr: 1, particleCount: 64 })
    expect(resolveWebGLBudget({ width: 800, devicePixelRatio: 3, performanceTier: 2 })).toEqual({ dpr: 1.5, particleCount: 208 })
    expect(resolveWebGLBudget({ width: 1440, devicePixelRatio: 3, performanceTier: 3 })).toEqual({ dpr: 2, particleCount: 520 })
  })
})

describe('lazy WebGL registry boundary', () => {
  it('loads all four real controller factories while preserving static fallback metadata', async () => {
    const registry = createPersonalEffectRegistry()
    for (const id of ['particle-field', 'shader-gradient', 'image-distortion', 'project-orbit'] as const) {
      const descriptor = registry.get(id)!
      expect(descriptor.fallback.length).toBeGreaterThan(12)
      await expect(descriptor.load()).resolves.toBeTypeOf('function')
    }
  })
})
