import { animate } from 'motion-v'

import type { EffectControllerFactory } from '../types'
import { createLifecycleController } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      let controls: { cancel(): void } | undefined
      const observer = new context.environment.IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        // The initial frame remains fully visible; enhancement only changes position.
        controls = animate(
          root,
          { transform: ['translateY(12px)', 'translateY(0px)'] },
          { duration: 0.35, ease: 'easeOut' },
        )
      }, { threshold: 0.12 })
      try {
        observer.observe(root)
      } catch (error) {
        observer.disconnect()
        throw error
      }
      return () => {
        observer.disconnect()
        controls?.cancel()
      }
    },
  })
