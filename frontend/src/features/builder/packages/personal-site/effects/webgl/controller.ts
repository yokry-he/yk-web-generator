import type {
  EffectController,
  EffectControllerContext,
  EffectControllerFactory,
  EffectControllerState,
} from '../types'
import { createWebGLResourceTracker, type WebGLResourceTracker } from './resources'

export interface WebGLBudgetInput {
  width: number
  devicePixelRatio: number
  performanceTier: 1 | 2 | 3
}

export interface WebGLBudget {
  dpr: number
  particleCount: number
}

export interface WebGLEffectSize extends WebGLBudget {
  width: number
  height: number
}

export interface WebGLEffectScene {
  render?(timestamp: number): void
  resize?(size: WebGLEffectSize): void
  pause?(): void
  resume?(): void
  dispose?(): void
  ready?: Promise<void>
}

export interface WebGLEffectSetupContext {
  canvas: HTMLCanvasElement
  resources: WebGLResourceTracker
  size: WebGLEffectSize
}

export type WebGLEffectSetup = (context: WebGLEffectSetupContext) => WebGLEffectScene

export interface WebGLControllerOptions {
  performanceTier?: 1 | 2 | 3
}

export interface WebGLEffectController extends EffectController {
  resize(): void
}

export class WebGLEnhancementFailure extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebGLEnhancementFailure'
  }
}

interface ShaderDiagnosticRenderer { debug: { onShaderError: unknown }; compile?: unknown }

export interface ShaderDiagnostics {
  compile(scene: unknown, camera: unknown): void
  assertHealthy(): void
}

export function installShaderDiagnostics(renderer: ShaderDiagnosticRenderer): ShaderDiagnostics {
  let failed = false
  renderer.debug.onShaderError = () => { failed = true }
  return {
    compile(scene, camera) {
      try {
        const compile = renderer.compile
        if (typeof compile === 'function') compile.call(renderer, scene, camera)
      } catch {
        throw new WebGLEnhancementFailure('webgl_shader_compile_failed')
      }
      if (failed) throw new WebGLEnhancementFailure('webgl_shader_compile_failed')
    },
    assertHealthy() {
      if (failed) throw new WebGLEnhancementFailure('webgl_shader_runtime_failed')
    },
  }
}

function safeDimension(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function isCanvasElement(value: Element): value is HTMLCanvasElement {
  return value.localName.toLowerCase() === 'canvas' &&
    typeof (value as unknown as { getContext?: unknown }).getContext === 'function'
}

export function resolveWebGLBudget(input: WebGLBudgetInput): WebGLBudget {
  const width = safeDimension(input.width)
  if (width === 0) return { dpr: 1, particleCount: 0 }
  const tier = input.performanceTier
  const dprCap = tier === 1 ? 1 : tier === 2 ? 1.5 : 2
  const base = width < 640 ? 184 : width < 1024 ? 320 : 520
  const density = tier === 1 ? 0.35 : tier === 2 ? 0.65 : 1
  return {
    dpr: Math.min(Math.max(Number.isFinite(input.devicePixelRatio) ? input.devicePixelRatio : 1, 1), dprCap),
    particleCount: Math.max(0, Math.floor(base * density)),
  }
}

function cleanupAll(...cleanups: Array<(() => void) | undefined>): void {
  const errors: unknown[] = []
  for (const cleanup of cleanups) {
    try { cleanup?.() } catch (error) { errors.push(error) }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'Multiple WebGL lifecycle cleanups failed')
}

export function createWebGLController(
  context: EffectControllerContext,
  setup: WebGLEffectSetup,
  options: WebGLControllerOptions = {},
): WebGLEffectController {
  let state: EffectControllerState = 'idle'
  let root: HTMLElement | undefined
  let canvas: HTMLCanvasElement | undefined
  let ownsCanvas = false
  let lifecycleResources: WebGLResourceTracker | undefined
  let sceneResources: WebGLResourceTracker | undefined
  let scene: WebGLEffectScene | undefined
  let frame: number | undefined
  let generation = 0
  let manuallyPaused = false
  let inViewport = true
  let contextLost = false
  let sceneFailed = false

  const documentVisible = () => root?.ownerDocument.visibilityState !== 'hidden'
  const canRun = () => !manuallyPaused && inViewport && documentVisible() && !contextLost

  const measure = (): WebGLEffectSize => {
    const bounds = (root ?? canvas)!.getBoundingClientRect()
    const width = safeDimension(bounds.width)
    const height = safeDimension(bounds.height)
    const devicePixelRatio = root?.ownerDocument.defaultView?.devicePixelRatio ?? 1
    return { width, height, ...resolveWebGLBudget({
      width,
      devicePixelRatio,
      performanceTier: options.performanceTier ?? 3,
    }) }
  }

  const stopFrame = () => {
    generation += 1
    if (frame !== undefined) {
      lifecycleResources?.releaseAnimationFrame(frame)
      context.environment.cancelAnimationFrame(frame)
    }
    frame = undefined
  }

  const scheduleFrame = () => {
    if (state !== 'mounted' || frame !== undefined || scene?.render === undefined) return
    const currentGeneration = generation
    let handle = 0
    handle = context.environment.requestAnimationFrame((timestamp) => {
      lifecycleResources?.releaseAnimationFrame(handle)
      if (frame === handle) frame = undefined
      if (state !== 'mounted' || currentGeneration !== generation) return
      try {
        scene?.render?.(timestamp)
      } catch (error) {
        if (error instanceof WebGLEnhancementFailure) {
          disableEnhancement()
          return
        }
        sceneFailed = true
        try { disposeScene() } catch { /* The registered static fallback remains visible. */ }
        state = canRun() ? 'mounted' : 'paused'
        return
      }
      scheduleFrame()
    })
    frame = handle
    lifecycleResources?.ownAnimationFrame(handle, (ownedHandle) => context.environment.cancelAnimationFrame(ownedHandle))
  }

  const disposeScene = () => {
    stopFrame()
    const currentScene = scene
    const currentResources = sceneResources
    scene = undefined
    sceneResources = undefined
    cleanupAll(
      currentScene?.dispose === undefined ? undefined : () => currentScene.dispose!(),
      currentResources?.dispose === undefined ? undefined : () => currentResources.dispose(),
    )
  }

  const activate = () => {
    if (scene !== undefined || sceneFailed || root === undefined || canvas === undefined) return
    const size = measure()
    if (size.width === 0 || size.height === 0) {
      state = 'mounted'
      return
    }
    const resources = createWebGLResourceTracker()
    let nextScene: WebGLEffectScene | undefined
    try {
      nextScene = setup({ canvas, resources, size })
      sceneResources = resources
      scene = nextScene
      nextScene.resize?.(size)
      if (canRun()) {
        state = 'mounted'
        nextScene.resume?.()
        scheduleFrame()
      } else {
        state = 'paused'
        nextScene.pause?.()
      }
      if (nextScene.ready !== undefined) {
        const mountedScene = nextScene
        void nextScene.ready.catch(() => {
          if (scene === mountedScene && state !== 'disposed') disableEnhancement()
        })
      }
    } catch (error) {
      sceneFailed = true
      scene = undefined
      sceneResources = undefined
      try {
        cleanupAll(
          nextScene?.dispose === undefined ? undefined : () => nextScene!.dispose!(),
          () => resources.dispose(),
        )
      } catch { /* Static content remains the authoritative fallback. */ }
      if (error instanceof WebGLEnhancementFailure) {
        disableEnhancement()
        return
      }
      state = canRun() ? 'mounted' : 'paused'
    }
  }

  const failClosed = (error: unknown): never => {
    state = 'disposed'
    const currentLifecycle = lifecycleResources
    const currentCanvas = canvas
    const cleanups: Array<() => void> = [disposeScene]
    if (currentLifecycle !== undefined) cleanups.push(() => currentLifecycle.dispose())
    if (ownsCanvas && currentCanvas !== undefined) cleanups.push(() => currentCanvas.remove())
    try {
      cleanupAll(...cleanups)
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'WebGL lifecycle and cleanup both failed')
    } finally {
      root = undefined
      canvas = undefined
      lifecycleResources = undefined
    }
    throw error
  }

  const disableEnhancement = () => {
    if (state === 'disposed') return
    state = 'disposed'
    const currentLifecycle = lifecycleResources
    const currentCanvas = canvas
    try {
      cleanupAll(
        disposeScene,
        currentLifecycle === undefined ? undefined : () => currentLifecycle.dispose(),
        ownsCanvas && currentCanvas !== undefined ? () => currentCanvas.remove() : undefined,
      )
    } catch { /* Cleanup is best-effort; static DOM is already authoritative. */ }
    root = undefined
    canvas = undefined
    lifecycleResources = undefined
  }

  const reconcile = (allowThrow: boolean) => {
    if (state === 'idle' || state === 'disposed') return
    if (!canRun()) {
      if (state === 'paused') return
      stopFrame()
      try {
        scene?.pause?.()
        state = 'paused'
      } catch (error) {
        if (allowThrow) failClosed(error)
        try { failClosed(error) } catch { /* Event-driven failures degrade to static content. */ }
      }
      return
    }
    if (scene === undefined) activate()
    if (scene === undefined || state === 'mounted') return
    try {
      scene.resume?.()
      state = 'mounted'
      scheduleFrame()
    } catch (error) {
      if (allowThrow) failClosed(error)
      try { failClosed(error) } catch { /* Event-driven failures degrade to static content. */ }
    }
  }

  const addListener = (target: EventTarget, type: string, listener: EventListener) => {
    try {
      context.environment.addEventListener(target, type, listener)
    } catch (error) {
      try {
        context.environment.removeEventListener(target, type, listener)
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], `Failed to register ${type} listener`)
      }
      throw error
    }
    lifecycleResources!.ownListener(() => context.environment.removeEventListener(target, type, listener))
  }

  const controller: WebGLEffectController = {
    get state() { return state },
    mount(nextRoot) {
      if (state !== 'idle') return
      root = nextRoot
      const rootElement = nextRoot as Element
      const matchingRoot = isCanvasElement(rootElement) ? rootElement : undefined
      const queriedCanvas = matchingRoot === undefined ? nextRoot.querySelector('canvas') : null
      const existingCanvas = matchingRoot ?? (queriedCanvas !== null && isCanvasElement(queriedCanvas) ? queriedCanvas : undefined)
      canvas = existingCanvas ?? nextRoot.ownerDocument.createElement('canvas')
      ownsCanvas = existingCanvas === undefined
      if (ownsCanvas) {
        canvas.setAttribute('aria-hidden', 'true')
        canvas.dataset.webglEffect = ''
        const effectAsset = nextRoot.dataset.effectAsset?.trim()
        if (effectAsset !== undefined && effectAsset !== '') canvas.dataset.effectAsset = effectAsset
        nextRoot.append(canvas)
      }
      lifecycleResources = createWebGLResourceTracker()
      try {
        const observer = new context.environment.IntersectionObserver((entries) => {
          const entry = entries.at(-1)
          if (entry === undefined) return
          inViewport = entry.isIntersecting
          reconcile(false)
        })
        lifecycleResources.ownObserver(observer)
        observer.observe(nextRoot)

        const ResizeObserverConstructor = context.environment.ResizeObserver
          ?? nextRoot.ownerDocument.defaultView?.ResizeObserver
        if (ResizeObserverConstructor !== undefined) {
          const resizeObserver = new ResizeObserverConstructor(() => controller.resize())
          lifecycleResources.ownObserver(resizeObserver)
          resizeObserver.observe(nextRoot)
        }

        addListener(nextRoot.ownerDocument, 'visibilitychange', () => reconcile(false))
        addListener(canvas, 'webglcontextlost', (event) => {
          event.preventDefault()
          contextLost = true
          try { disposeScene() } catch { /* The fallback remains visible even after hostile cleanup. */ }
          state = 'paused'
        })
        addListener(canvas, 'webglcontextrestored', () => {
          contextLost = false
          sceneFailed = false
          activate()
          reconcile(false)
        })
        const view = nextRoot.ownerDocument.defaultView
        if (view !== null) addListener(view, 'resize', () => controller.resize())
        state = 'mounted'
        activate()
      } catch (error) {
        try { failClosed(error) } catch { /* Mount failures atomically preserve the registered static fallback. */ }
      }
    },
    resize() {
      if (state === 'idle' || state === 'disposed') return
      const size = measure()
      if (size.width === 0 || size.height === 0) {
        try { disposeScene() } catch { /* Static fallback remains visible. */ }
        state = canRun() ? 'mounted' : 'paused'
        return
      }
      if (scene === undefined) activate()
      else {
        try {
          scene.resize?.(size)
        } catch {
          sceneFailed = true
          try { disposeScene() } catch { /* The registered static fallback remains visible. */ }
          state = canRun() ? 'mounted' : 'paused'
          return
        }
      }
      reconcile(false)
    },
    pause() {
      if (state === 'idle' || state === 'disposed' || manuallyPaused) return
      manuallyPaused = true
      reconcile(true)
    },
    resume() {
      if (state === 'idle' || state === 'disposed' || !manuallyPaused) return
      manuallyPaused = false
      reconcile(true)
    },
    dispose() {
      if (state === 'disposed') return
      state = 'disposed'
      const currentLifecycle = lifecycleResources
      const currentCanvas = canvas
      const removeOwnedCanvas = ownsCanvas
      try {
        cleanupAll(
          disposeScene,
          currentLifecycle === undefined ? undefined : () => currentLifecycle.dispose(),
          removeOwnedCanvas && currentCanvas !== undefined ? () => currentCanvas.remove() : undefined,
        )
      } finally {
        root = undefined
        canvas = undefined
        lifecycleResources = undefined
      }
    },
  }
  return controller
}

export function createWebGLEffectFactory(
  setup: WebGLEffectSetup,
  options?: WebGLControllerOptions,
): EffectControllerFactory {
  return (context) => createWebGLController(context, setup, options)
}
