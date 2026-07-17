import { animate } from 'motion-v'

import type { EffectControllerFactory } from '../types'
import { createLifecycleController, ownStyle, rollback, runCleanups } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      const transform = ownStyle(root, 'transform')
      const opacity = ownStyle(root, 'opacity')
      const letterSpacing = ownStyle(root, 'letter-spacing')
      let active = true
      const apply = (phase: number) => {
        if (!active) return
        const wave = Math.sin(phase * Math.PI * 2)
        transform.set(`translate3d(0, ${(-1.5 * wave).toFixed(3)}px, 0)`)
        opacity.set((0.98 + Math.abs(wave) * 0.02).toFixed(3))
        letterSpacing.set(`${(0.008 + Math.abs(wave) * 0.012).toFixed(3)}em`)
      }
      let controls: { cancel(): void } | undefined
      try {
        controls = animate(0, 1, {
          duration: 2,
          ease: 'easeInOut',
          repeat: Infinity,
          repeatType: 'mirror',
          onUpdate: apply,
        })
      } catch (error) {
        active = false
        rollback(error, transform.restore, opacity.restore, letterSpacing.restore)
      }
      return () => {
        active = false
        runCleanups(
          () => controls?.cancel(),
          transform.restore,
          opacity.restore,
          letterSpacing.restore,
        )
      }
    },
  })
