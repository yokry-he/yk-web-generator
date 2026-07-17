// @vitest-environment happy-dom

import { Window } from 'happy-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createPersonalEffectRegistry } from '../registry'
import {
  createWebGLController,
  installShaderDiagnostics,
  resolveWebGLBudget,
  type WebGLEffectScene,
} from './controller'
import { createWebGLResourceTracker } from './resources'
import { PARTICLE_CAPACITY, applyParticleBudget } from './particleField'
import { ownOrbitMaterials } from './projectOrbit'
import {
  DISTORTION_FRAGMENT_SHADER,
  DISTORTION_VERTEX_SHADER,
  createImageDistortionEffect,
  defaultAssetLoader,
} from './imageDistortion'
import type { EffectControllerContext, EffectEnvironment } from '../types'

interface FakeEnvironment extends EffectEnvironment {
  intersection(isIntersecting: boolean): void
  flushFrame(timestamp?: number): void
  flushCancelledFrame(timestamp?: number): void
  pendingFrames(): number
  listenerBalance(): number
  cancelledFrames(): number
  resize(): void
  resizeDisconnect: ReturnType<typeof vi.fn>
}

function fakeEnvironment(): FakeEnvironment {
  let intersectionCallback: IntersectionObserverCallback = () => undefined
  let resizeCallback: ResizeObserverCallback = () => undefined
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
  const resizeDisconnect = vi.fn()
  class FakeResizeObserver {
    constructor(callback: ResizeObserverCallback) { resizeCallback = callback }
    observe = vi.fn()
    disconnect = resizeDisconnect
  }
  return {
    IntersectionObserver: FakeObserver,
    ResizeObserver: FakeResizeObserver,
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
    resize() { resizeCallback([], {} as ResizeObserver) },
    resizeDisconnect,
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

  it('uses global object identity across categories and rejects ownership after disposal', () => {
    const tracker = createWebGLResourceTracker()
    const shared = fakeDisposable()
    tracker.ownGeometry(shared)
    tracker.ownTexture(shared)
    tracker.dispose()
    expect(shared.dispose).toHaveBeenCalledOnce()
    expect(() => tracker.ownRenderer(fakeDisposable())).toThrowError(/resource_tracker_disposed/)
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
    const failedRoot = sizedRoot()
    expect(() => failed.mount(failedRoot)).not.toThrow()
    expect(failed.state).toBe('disposed')
    expect(failedRoot.querySelector('canvas')).toBeNull()
    expect(failedResource.dispose).toHaveBeenCalledOnce()

    const hostileRoot = sizedRoot()
    let hostileCanvas: HTMLCanvasElement | undefined
    const hostileRemoval = createWebGLController(context(), ({ canvas: owned }) => {
      hostileCanvas = owned
      owned.remove = () => { throw new Error('remove failed') }
      throw new Error('enhancement failed')
    })
    hostileRemoval.mount(hostileRoot)
    expect(hostileRemoval.state).toBe('disposed')
    expect(hostileCanvas?.hidden).toBe(true)
  })

  it('stays disposed after observer or listener mount failures', () => {
    const observerContext = context()
    observerContext.environment.IntersectionObserver = class {
      constructor() { throw new Error('observer failed') }
      observe() {}
      disconnect() {}
    }
    const observerRoot = sizedRoot()
    const observerController = createWebGLController(observerContext, () => ({}))
    observerController.mount(observerRoot)
    expect(observerController.state).toBe('disposed')
    expect(observerRoot.querySelector('canvas')).toBeNull()
    observerController.resize()
    observerController.resume()
    expect(observerController.state).toBe('disposed')

    const listenerContext = context()
    const originalAdd = listenerContext.environment.addEventListener
    listenerContext.environment.addEventListener = (target, type, listener, options) => {
      originalAdd(target, type, listener, options)
      throw new Error('listener failed')
    }
    const listenerController = createWebGLController(listenerContext, () => ({}))
    listenerController.mount(sizedRoot())
    expect(listenerController.state).toBe('disposed')
    expect(listenerContext.environment.listenerBalance()).toBe(0)

    const resizeContext = context()
    resizeContext.environment.ResizeObserver = class {
      observe() { throw new Error('resize observe failed') }
      disconnect() {}
    }
    const resizeRoot = sizedRoot()
    const resizeFailure = createWebGLController(resizeContext, () => ({}))
    resizeFailure.mount(resizeRoot)
    expect(resizeFailure.state).toBe('disposed')
    expect(resizeRoot.querySelector('canvas')).toBeNull()
  })

  it('uses the owner-window ResizeObserver and disconnects it once', () => {
    const ctx = context()
    const resize = vi.fn()
    const controller = createWebGLController(ctx, () => ({ resize }))
    controller.mount(sizedRoot())
    expect(resize).toHaveBeenCalledOnce()
    ctx.environment.resize()
    expect(resize).toHaveBeenCalledTimes(2)
    controller.dispose()
    controller.dispose()
    expect(ctx.environment.resizeDisconnect).toHaveBeenCalledOnce()
  })

  it('recognizes and preserves an external canvas from another realm', () => {
    const foreignWindow = new Window()
    const canvas = foreignWindow.document.createElement('canvas')
    Object.defineProperty(canvas, 'getBoundingClientRect', {
      value: () => ({ width: 640, height: 360, top: 0, left: 0, right: 640, bottom: 360, x: 0, y: 0, toJSON: () => ({}) }),
    })
    foreignWindow.document.body.append(canvas)
    const controller = createWebGLController(context(), ({ canvas: mounted }) => {
      expect(mounted).toBe(canvas)
      return {}
    })
    controller.mount(canvas as unknown as HTMLElement)
    expect(foreignWindow.document.querySelectorAll('canvas')).toHaveLength(1)
    controller.dispose()
    expect(canvas.isConnected).toBe(true)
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
    expect(failed.state).toBe('disposed')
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
    expect(renderController.state).toBe('disposed')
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
    expect(resizeController.state).toBe('disposed')

    const externalContext = context()
    const externalCanvas = document.createElement('canvas')
    externalCanvas.getBoundingClientRect = sizedRoot().getBoundingClientRect
    document.body.append(externalCanvas)
    const external = createWebGLController(externalContext, () => ({ render() { throw new Error('renderer failed') } }))
    external.mount(externalCanvas)
    externalContext.environment.flushFrame()
    expect(external.state).toBe('disposed')
    expect(externalCanvas.isConnected).toBe(true)
    expect(externalCanvas.hidden).toBe(false)
    expect(externalContext.environment.pendingFrames()).toBe(0)
    expect(externalContext.environment.listenerBalance()).toBe(0)
  })

  it('caps DPR and particle density by viewport and performance tier', () => {
    expect(resolveWebGLBudget({ width: 480, devicePixelRatio: 3, performanceTier: 1 })).toEqual({ dpr: 1, particleCount: 64 })
    expect(resolveWebGLBudget({ width: 800, devicePixelRatio: 3, performanceTier: 2 })).toEqual({ dpr: 1.5, particleCount: 208 })
    expect(resolveWebGLBudget({ width: 1440, devicePixelRatio: 3, performanceTier: 3 })).toEqual({ dpr: 2, particleCount: 520 })
    expect(resolveWebGLBudget({ width: Number.NaN, devicePixelRatio: Number.POSITIVE_INFINITY, performanceTier: 3 })).toEqual({ dpr: 1, particleCount: 0 })
    expect(resolveWebGLBudget({ width: -10, devicePixelRatio: -2, performanceTier: 2 })).toEqual({ dpr: 1, particleCount: 0 })
  })

  it('fails closed on first-frame shader diagnostics and async asset rejection', async () => {
    const root = sizedRoot()
    const shaderContext = context()
    const renderer = { debug: { onShaderError: vi.fn() }, compile: vi.fn() }
    const diagnostics = installShaderDiagnostics(renderer)
    const resource = fakeDisposable()
    const shaderController = createWebGLController(shaderContext, ({ resources }) => {
      resources.ownGeometry(resource)
      return {
        render() {
          renderer.debug.onShaderError()
          diagnostics.assertHealthy()
        },
      }
    })
    shaderController.mount(root)
    const canvas = root.querySelector('canvas')!
    expect(() => shaderContext.environment.flushFrame()).not.toThrow()
    expect(shaderController.state).toBe('disposed')
    expect(resource.dispose).toHaveBeenCalledOnce()
    expect(canvas.isConnected).toBe(false)
    expect(root.hasAttribute('data-static-fallback')).toBe(true)
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(shaderController.state).toBe('disposed')

    const assetContext = context()
    const assetResource = fakeDisposable()
    const assetRoot = sizedRoot()
    const assetController = createWebGLController(assetContext, ({ resources }) => {
      resources.ownTexture(assetResource)
      return { ready: Promise.reject(new Error('asset failed')) }
    })
    assetController.mount(assetRoot)
    await Promise.resolve()
    await Promise.resolve()
    expect(assetController.state).toBe('disposed')
    expect(assetResource.dispose).toHaveBeenCalledOnce()
    expect(assetRoot.querySelector('canvas')).toBeNull()
    expect(assetRoot.hasAttribute('data-static-fallback')).toBe(true)
  })

  it('uses the image-distortion asset loader and atomically cleans a real rejection path', async () => {
    const rendererDispose = vi.fn()
    const geometryDispose = vi.fn()
    const materialDispose = vi.fn()
    class Renderer {
      debug: { onShaderError: unknown } = { onShaderError: null }
      setPixelRatio() {}
      setSize() {}
      compile() {}
      render() {}
      dispose = rendererDispose
    }
    class Scene { add() {} }
    class Camera {}
    class Geometry { dispose = geometryDispose }
    class Material { dispose = materialDispose }
    class Mesh {}
    const fakeThree = {
      WebGLRenderer: Renderer,
      Scene,
      OrthographicCamera: Camera,
      PlaneGeometry: Geometry,
      ShaderMaterial: Material,
      Mesh,
    } as unknown as typeof import('three')
    const loadAsset = vi.fn(async () => { throw new Error('texture rejected') })
    const factory = createImageDistortionEffect(fakeThree, loadAsset)
    const root = sizedRoot()
    root.dataset.effectAsset = '/trusted/image.webp'
    const controller = factory(context())
    controller.mount(root)
    await Promise.resolve()
    await Promise.resolve()
    expect(loadAsset).toHaveBeenCalledWith('/trusted/image.webp')
    expect(controller.state).toBe('disposed')
    expect(root.querySelector('canvas')).toBeNull()
    expect(rendererDispose).toHaveBeenCalledOnce()
    expect(geometryDispose).toHaveBeenCalledOnce()
    expect(materialDispose).toHaveBeenCalledOnce()
    expect(root.hasAttribute('data-static-fallback')).toBe(true)
  })
})

describe('effect-specific allocation helpers', () => {
  it('preallocates a bounded particle buffer and updates draw range in both directions', () => {
    expect(PARTICLE_CAPACITY).toBe(520)
    const geometry = { setDrawRange: vi.fn() }
    applyParticleBudget(geometry, 64)
    applyParticleBudget(geometry, 520)
    applyParticleBudget(geometry, 208)
    expect(geometry.setDrawRange.mock.calls).toEqual([[0, 64], [0, 520], [0, 208]])
  })

  it('owns each orbit material immediately when a later constructor fails', () => {
    const tracker = createWebGLResourceTracker()
    const first = fakeDisposable()
    let calls = 0
    expect(() => ownOrbitMaterials(tracker, () => {
      calls += 1
      if (calls === 2) throw new Error('material construction failed')
      return first
    })).toThrowError(/material construction failed/)
    tracker.dispose()
    expect(first.dispose).toHaveBeenCalledOnce()
  })

  it('samples the loaded texture through bounded UV distortion shaders', () => {
    expect(DISTORTION_VERTEX_SHADER).toMatch(/varying\s+vec2\s+vUv/)
    expect(DISTORTION_VERTEX_SHADER).toMatch(/vUv\s*=\s*uv/)
    expect(DISTORTION_FRAGMENT_SHADER).toMatch(/uniform\s+sampler2D\s+uTexture/)
    expect(DISTORTION_FRAGMENT_SHADER).toMatch(/texture2D\s*\(\s*uTexture/)
    expect(DISTORTION_FRAGMENT_SHADER).toContain('0.008')
    expect(DISTORTION_FRAGMENT_SHADER).toMatch(/clamp\s*\(/)
  })

  it('disposes TextureLoader placeholders once on synchronous, async, and abort failures', async () => {
    const syncDispose = vi.fn()
    const syncThree = {
      TextureLoader: class {
        load(_url: string, _success: (texture: unknown) => void, _progress: undefined, fail: (error: unknown) => void) {
          const placeholder = { dispose: syncDispose }
          fail(new Error('sync failure'))
          return placeholder
        }
      },
    } as unknown as typeof import('three')
    await expect(defaultAssetLoader(syncThree)('/sync.webp')).rejects.toThrowError(/image_distortion_asset_failed/)
    expect(syncDispose).toHaveBeenCalledOnce()

    const asyncDispose = vi.fn()
    let rejectAsync: ((error: unknown) => void) | undefined
    const asyncThree = {
      TextureLoader: class {
        load(_url: string, _success: (texture: unknown) => void, _progress: undefined, fail: (error: unknown) => void) {
          rejectAsync = fail
          return { dispose: asyncDispose }
        }
      },
    } as unknown as typeof import('three')
    const asyncLoad = defaultAssetLoader(asyncThree)('/async.webp')
    rejectAsync?.(new DOMException('Aborted', 'AbortError'))
    rejectAsync?.(new Error('late duplicate failure'))
    await expect(asyncLoad).rejects.toThrowError(/image_distortion_asset_failed/)
    expect(asyncDispose).toHaveBeenCalledOnce()
  })

  it('handles synchronous TextureLoader success without TDZ and transfers disposal ownership', async () => {
    const texture = { dispose: vi.fn() }
    const successThree = {
      TextureLoader: class {
        load(_url: string, success: (value: unknown) => void) {
          success(texture)
          return texture
        }
      },
    } as unknown as typeof import('three')
    const loaded = await defaultAssetLoader(successThree)('/success.webp')
    expect(loaded).toBe(texture)
    expect(texture.dispose).not.toHaveBeenCalled()
    const tracker = createWebGLResourceTracker()
    tracker.ownTexture(loaded)
    tracker.dispose()
    expect(texture.dispose).toHaveBeenCalledOnce()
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
