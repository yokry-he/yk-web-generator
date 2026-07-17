import type {
  EffectController,
  EffectControllerContext,
  EffectControllerState,
} from '../types'

export interface EffectLifecycle {
  start(root: HTMLElement): () => void
}

export function createLifecycleController(
  _context: EffectControllerContext,
  lifecycle: EffectLifecycle,
): EffectController {
  let state: EffectControllerState = 'idle'
  let root: HTMLElement | undefined
  let stop: (() => void) | undefined

  const stopCurrent = () => {
    const cleanup = stop
    stop = undefined
    cleanup?.()
  }

  const start = () => {
    if (root === undefined) return
    try {
      stop = lifecycle.start(root)
    } catch (error) {
      stopCurrent()
      state = 'disposed'
      throw error
    }
  }

  return {
    get state() {
      return state
    },
    mount(nextRoot) {
      if (state !== 'idle') return
      root = nextRoot
      state = 'mounted'
      start()
    },
    pause() {
      if (state !== 'mounted') return
      stopCurrent()
      state = 'paused'
    },
    resume() {
      if (state !== 'paused') return
      state = 'mounted'
      start()
    },
    dispose() {
      if (state === 'disposed') return
      stopCurrent()
      root = undefined
      state = 'disposed'
    },
  }
}

export function listen(
  context: EffectControllerContext,
  target: EventTarget,
  type: string,
  listener: EventListener,
  options?: AddEventListenerOptions,
): () => void {
  try {
    context.environment.addEventListener(target, type, listener, options)
  } catch (error) {
    context.environment.removeEventListener(target, type, listener, options)
    throw error
  }
  return () => context.environment.removeEventListener(target, type, listener, options)
}

export function restoreStyle(
  root: HTMLElement,
  property: string,
  original: string,
): void {
  if (original === '') root.style.removeProperty(property)
  else root.style.setProperty(property, original)
}

