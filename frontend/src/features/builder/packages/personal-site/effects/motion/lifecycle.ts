import type {
  EffectController,
  EffectControllerContext,
  EffectControllerState,
} from '../types'

export interface EffectLifecycle {
  start(root: HTMLElement): () => void
}

export interface OwnedStyle {
  set(value: string, priority?: string): void
  restore(): void
}

export function runCleanups(...cleanups: Array<(() => void) | undefined>): void {
  const errors: unknown[] = []
  for (const cleanup of cleanups) {
    try {
      cleanup?.()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'Multiple effect cleanups failed')
}

export function rollback(error: unknown, ...cleanups: Array<(() => void) | undefined>): never {
  try {
    runCleanups(...cleanups)
  } catch (cleanupError) {
    throw new AggregateError([error, cleanupError], 'Effect setup and rollback both failed')
  }
  throw error
}

export function ownStyle(root: HTMLElement, property: string): OwnedStyle {
  const original = {
    value: root.style.getPropertyValue(property),
    priority: root.style.getPropertyPriority(property),
  }
  let lastOwned: typeof original | undefined
  const current = () => ({
    value: root.style.getPropertyValue(property),
    priority: root.style.getPropertyPriority(property),
  })
  return {
    set(value, priority = '') {
      root.style.setProperty(property, value, priority)
      lastOwned = current()
    },
    restore() {
      if (lastOwned === undefined) return
      const now = current()
      if (now.value !== lastOwned.value || now.priority !== lastOwned.priority) return
      if (original.value === '') root.style.removeProperty(property)
      else root.style.setProperty(property, original.value, original.priority)
      lastOwned = undefined
    },
  }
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
    if (root !== undefined) stop = lifecycle.start(root)
  }

  return {
    get state() {
      return state
    },
    mount(nextRoot) {
      if (state !== 'idle') return
      root = nextRoot
      state = 'mounted'
      try {
        start()
      } catch (error) {
        try {
          stopCurrent()
        } finally {
          root = undefined
          state = 'disposed'
        }
        throw error
      }
    },
    pause() {
      if (state !== 'mounted') return
      try {
        stopCurrent()
      } catch (error) {
        root = undefined
        state = 'disposed'
        throw error
      }
      state = 'paused'
    },
    resume() {
      if (state !== 'paused') return
      state = 'mounted'
      try {
        start()
      } catch (error) {
        try {
          stopCurrent()
        } finally {
          root = undefined
          state = 'disposed'
        }
        throw error
      }
    },
    dispose() {
      if (state === 'disposed') return
      try {
        stopCurrent()
      } finally {
        root = undefined
        state = 'disposed'
      }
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
    try {
      context.environment.removeEventListener(target, type, listener, options)
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `Failed to register ${type} listener`)
    }
    throw error
  }
  return () => context.environment.removeEventListener(target, type, listener, options)
}
