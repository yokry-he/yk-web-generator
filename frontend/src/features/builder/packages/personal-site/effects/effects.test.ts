// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'

import { personalSiteBusinessDescriptors } from '../components/registry'
import {
  PERSONAL_EFFECT_IDS,
  createPersonalEffectRegistry,
} from './registry'
import type {
  EffectController,
  EffectEnvironment,
  PersonalEffectId,
  ResolvedPersonalEffect,
} from './types'

const EXPECTED_IDS = [
  'scroll-reveal',
  'magnetic-pointer',
  'spotlight-surface',
  'kinetic-heading',
  'depth-tilt',
  'particle-field',
  'shader-gradient',
  'image-distortion',
  'project-orbit',
  'terminal-sequence',
] as const

interface FakeEnvironment extends EffectEnvironment {
  observer: {
    observe: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
    reveal(): void
  }
  listenerBalance(): number
  pendingAnimationFrames(): number
  pendingTimers(): number
  runAnimationFrame(): void
  runTimer(): void
}

function fakeEnvironment(): FakeEnvironment {
  let observerCallback: IntersectionObserverCallback = () => undefined
  const observer = {
    observe: vi.fn(),
    disconnect: vi.fn(),
    reveal: () => observerCallback([
      { isIntersecting: true } as IntersectionObserverEntry,
    ], {} as IntersectionObserver),
  }
  let nextHandle = 1
  const animationFrames = new Map<number, FrameRequestCallback>()
  const timers = new Map<number, () => void>()
  let listeners = 0

  class FakeObserver {
    constructor(callback: IntersectionObserverCallback) {
      observerCallback = callback
    }
    observe = observer.observe
    disconnect = observer.disconnect
    unobserve = vi.fn()
    takeRecords = () => []
    root = null
    rootMargin = '0px'
    thresholds = [0]
  }

  return {
    IntersectionObserver: FakeObserver,
    requestAnimationFrame(callback) {
      const handle = nextHandle++
      animationFrames.set(handle, callback)
      return handle
    },
    cancelAnimationFrame(handle) {
      animationFrames.delete(handle)
    },
    setTimeout(callback) {
      const handle = nextHandle++
      timers.set(handle, callback)
      return handle
    },
    clearTimeout(handle) {
      timers.delete(handle)
    },
    addEventListener(target, type, listener, options) {
      target.addEventListener(type, listener, options)
      listeners += 1
    },
    removeEventListener(target, type, listener, options) {
      target.removeEventListener(type, listener, options)
      listeners -= 1
    },
    observer,
    listenerBalance: () => listeners,
    pendingAnimationFrames: () => animationFrames.size,
    pendingTimers: () => timers.size,
    runAnimationFrame() {
      const pending = [...animationFrames.values()]
      animationFrames.clear()
      for (const callback of pending) callback(16)
    },
    runTimer() {
      const pending = [...timers.values()]
      timers.clear()
      for (const callback of pending) callback()
    },
  }
}

async function loadController(
  effect: ResolvedPersonalEffect,
  environment: EffectEnvironment,
): Promise<EffectController> {
  const create = await effect.load()
  return create({ environment })
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('personal effect registry', () => {
  it('locks ten exact IDs and full component compatibility in both directions', () => {
    expect(PERSONAL_EFFECT_IDS).toEqual(EXPECTED_IDS)
    const registry = createPersonalEffectRegistry()
    expect(registry.list().map((effect) => effect.id)).toEqual(EXPECTED_IDS)

    const descriptors = personalSiteBusinessDescriptors()
    const expected = new Map(EXPECTED_IDS.map((id) => [id, [] as string[]]))
    for (const component of descriptors) {
      for (const effectId of component.allowedEffects) expected.get(effectId as PersonalEffectId)!.push(component.type)
    }
    for (const effect of registry.list()) {
      expect(effect.compatibleComponents, effect.id).toEqual(expected.get(effect.id))
    }
  })

  it('rejects unknown, duplicate, incompatible, conflicting, and malformed selections', () => {
    const registry = createPersonalEffectRegistry()
    expect(() => registry.resolve('editorial-hero', ['missing' as PersonalEffectId])).toThrowError(/unknown_effect/)
    expect(() => registry.resolve('editorial-hero', ['scroll-reveal', 'scroll-reveal'])).toThrowError(/duplicate_effect/)
    expect(() => registry.resolve('site-header', ['depth-tilt'])).toThrowError(/incompatible_effect/)
    expect(() => registry.resolve('unknown-component', [])).toThrowError(/unknown_component/)
    expect(() => registry.resolve('scene-hero-3d', ['particle-field', 'shader-gradient'])).toThrowError(/effect_conflict/)
    expect(() => registry.resolve('scene-hero-3d', new Proxy(['particle-field'], {}))).toThrowError(/invalid_effect_selection/)
    expect(() => registry.resolve('scene-hero-3d', new Array(1) as PersonalEffectId[])).toThrowError(/invalid_effect_selection/)
    const outOfRange = ['particle-field'] as PersonalEffectId[]
    Object.defineProperty(outOfRange, '2', { value: 'shader-gradient', enumerable: true })
    expect(() => registry.resolve('scene-hero-3d', outOfRange)).toThrowError(/invalid_effect_selection/)
  })

  it('rejects capability accessors and proxies without evaluating values', () => {
    const registry = createPersonalEffectRegistry()
    const getter = vi.fn(() => true)
    const capabilities = Object.create(Object.prototype)
    Object.defineProperty(capabilities, 'reducedMotion', { enumerable: true, get: getter })
    expect(() => registry.resolve('site-header', ['scroll-reveal'], capabilities)).toThrowError(/invalid_capabilities/)
    expect(getter).not.toHaveBeenCalled()
    expect(() => registry.resolve('site-header', ['scroll-reveal'], new Proxy({}, {}))).toThrowError(/invalid_capabilities/)
  })

  it('downgrades effects for reduced motion, pointer capability, and performance budget', () => {
    const registry = createPersonalEffectRegistry()
    expect(registry.resolve('editorial-hero', ['scroll-reveal'], { reducedMotion: true })[0]!.mode).toBe('static')
    for (const id of ['magnetic-pointer', 'spotlight-surface'] as const) {
      expect(registry.resolve(id === 'magnetic-pointer' ? 'contact-panel' : 'profile-summary', [id], {
        pointer: 'coarse', hover: false,
      })[0]!.mode).toBe('static')
    }
    expect(registry.resolve('project-wall-3d', ['depth-tilt'], { pointer: 'coarse', hover: false })[0]!.mode).toBe('static')
    expect(registry.resolve('scene-hero-3d', ['particle-field'], { performanceTier: 2 })[0]!.mode).toBe('static')
    expect(() => registry.resolve('editorial-hero', ['scroll-reveal'], { performanceTier: 4 as 1 })).toThrowError(/invalid_capabilities/)
  })

  it('returns isolated immutable descriptors without leaking registry ownership', () => {
    const first = createPersonalEffectRegistry()
    const second = createPersonalEffectRegistry()
    const firstDescriptor = first.list()[0]!
    expect(Object.isFrozen(firstDescriptor)).toBe(true)
    expect(Object.isFrozen(firstDescriptor.compatibleComponents)).toBe(true)
    expect(() => (firstDescriptor.compatibleComponents as string[]).push('malicious')).toThrow()
    ;(firstDescriptor.load as unknown as { marker?: string }).marker = 'malicious'
    expect(second.list()[0]!.compatibleComponents).not.toContain('malicious')
    expect((first.list()[0]!.load as unknown as { marker?: string }).marker).toBeUndefined()
    expect((second.list()[0]!.load as unknown as { marker?: string }).marker).toBeUndefined()
    expect(first.list()[0]).not.toBe(firstDescriptor)
  })

  it('keeps WebGL implementations lazy and exposes meaningful static fallbacks', async () => {
    const registry = createPersonalEffectRegistry()
    for (const id of ['particle-field', 'shader-gradient', 'image-distortion', 'project-orbit'] as const) {
      const descriptor = registry.get(id)!
      expect(descriptor.runtime).toBe('webgl')
      expect(descriptor.fallback.length).toBeGreaterThan(12)
      await expect(descriptor.load()).rejects.toThrowError(/webgl_effect_not_available/)
    }
  })
})

describe.each([
  ['scroll-reveal', 'site-header'],
  ['magnetic-pointer', 'contact-panel'],
  ['spotlight-surface', 'profile-summary'],
  ['kinetic-heading', 'editorial-hero'],
  ['depth-tilt', 'project-list'],
  ['terminal-sequence', 'editorial-hero'],
] as const)('%s controller', (effectId, componentId) => {
  it('mounts, pauses, resumes, and disposes idempotently without hiding content', async () => {
    const environment = fakeEnvironment()
    const root = document.createElement('section')
    root.textContent = 'Static content remains readable'
    document.body.append(root)
    const registry = createPersonalEffectRegistry()
    const resolved = effectId === 'terminal-sequence'
      ? registry.resolveBackground([effectId])[0]!
      : registry.resolve(componentId, [effectId])[0]!
    const controller = await loadController(resolved, environment)

    controller.mount(root)
    controller.mount(root)
    expect(controller.state).toBe('mounted')
    expect(root.textContent).toContain('Static content remains readable')
    expect(root.hidden).toBe(false)
    expect(getComputedStyle(root).visibility).not.toBe('hidden')
    controller.pause()
    controller.pause()
    expect(controller.state).toBe('paused')
    expect(environment.pendingAnimationFrames()).toBe(0)
    expect(environment.pendingTimers()).toBe(0)
    controller.resume()
    controller.resume()
    expect(controller.state).toBe('mounted')
    controller.dispose()
    controller.dispose()
    expect(controller.state).toBe('disposed')
    expect(environment.listenerBalance()).toBe(0)
    expect(environment.pendingAnimationFrames()).toBe(0)
    expect(environment.pendingTimers()).toBe(0)
    expect(environment.observer.disconnect).toHaveBeenCalledTimes(effectId === 'scroll-reveal' ? 2 : 0)
  })
})

describe('controller failure and static behavior', () => {
  it('rolls back listeners when mounting fails', async () => {
    const environment = fakeEnvironment()
    const originalAdd = environment.addEventListener
    environment.addEventListener = (target, type, listener, options) => {
      originalAdd(target, type, listener, options)
      throw new Error('mount exploded')
    }
    const root = document.createElement('div')
    const resolved = createPersonalEffectRegistry().resolve('contact-panel', ['magnetic-pointer'])[0]!
    const controller = await loadController(resolved, environment)
    expect(() => controller.mount(root)).toThrowError('mount exploded')
    expect(controller.state).toBe('disposed')
    expect(environment.listenerBalance()).toBe(0)
  })

  it('rolls back observer and owned styles when mounting fails', async () => {
    const observerEnvironment = fakeEnvironment()
    observerEnvironment.observer.observe.mockImplementation(() => {
      throw new Error('observe exploded')
    })
    const reveal = createPersonalEffectRegistry().resolve('site-header', ['scroll-reveal'])[0]!
    const revealController = await loadController(reveal, observerEnvironment)
    expect(() => revealController.mount(document.createElement('div'))).toThrowError('observe exploded')
    expect(observerEnvironment.observer.disconnect).toHaveBeenCalledOnce()

    const pointerEnvironment = fakeEnvironment()
    const originalAdd = pointerEnvironment.addEventListener
    pointerEnvironment.addEventListener = (target, type, listener, options) => {
      originalAdd(target, type, listener, options)
      throw new Error('listener exploded')
    }
    const root = document.createElement('div')
    root.style.transformStyle = 'flat'
    const tilt = createPersonalEffectRegistry().resolve('project-list', ['depth-tilt'])[0]!
    const tiltController = await loadController(tilt, pointerEnvironment)
    expect(() => tiltController.mount(root)).toThrowError('listener exploded')
    expect(root.style.transformStyle).toBe('flat')
    expect(pointerEnvironment.listenerBalance()).toBe(0)
  })

  it('uses a no-op static controller for accessibility downgrades', async () => {
    const environment = fakeEnvironment()
    const root = document.createElement('div')
    root.textContent = 'Always visible'
    const resolved = createPersonalEffectRegistry().resolve('contact-panel', ['magnetic-pointer'], {
      reducedMotion: true,
      pointer: 'coarse',
      hover: false,
    })[0]!
    const controller = await loadController(resolved, environment)
    controller.mount(root)
    controller.pause()
    controller.resume()
    controller.dispose()
    expect(root.textContent).toBe('Always visible')
    expect(root.getAttribute('style')).toBeNull()
    expect(environment.listenerBalance()).toBe(0)
    expect(environment.pendingAnimationFrames()).toBe(0)
    expect(environment.pendingTimers()).toBe(0)
  })
})
