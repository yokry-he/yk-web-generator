import type { EffectControllerFactory } from '../types'
import { createLifecycleController, restoreStyle } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      const original = root.style.getPropertyValue('--personal-kinetic-phase')
      let frame: number | undefined
      const tick: FrameRequestCallback = (time) => {
        root.style.setProperty('--personal-kinetic-phase', String((time % 2000) / 2000))
        frame = context.environment.requestAnimationFrame(tick)
      }
      frame = context.environment.requestAnimationFrame(tick)
      return () => {
        if (frame !== undefined) context.environment.cancelAnimationFrame(frame)
        restoreStyle(root, '--personal-kinetic-phase', original)
      }
    },
  })

