import { animate } from 'motion-v'

import type { EffectControllerFactory } from '../types'
import { createLifecycleController, ownStyle, rollback, runCleanups } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      let active = true
      let revealed = false
      let frame: number | undefined
      const controls: Array<{ cancel(): void }> = []
      const transform = ownStyle(root, 'transform')
      const opacity = ownStyle(root, 'opacity')
      const observer = new context.environment.IntersectionObserver((entries) => {
        if (!active || revealed || !entries.some((entry) => entry.isIntersecting)) return
        revealed = true
        observer.disconnect()
        transform.set('translate3d(0, 12px, 0)')
        opacity.set('0.98')
        frame = context.environment.requestAnimationFrame(() => {
          frame = undefined
          if (!active) return
          controls.push(animate(0, 1, {
            duration: 0.35,
            ease: 'easeOut',
            onUpdate(progress) {
              if (!active) return
              transform.set(`translate3d(0, ${(12 * (1 - progress)).toFixed(3)}px, 0)`)
              opacity.set((0.98 + progress * 0.02).toFixed(3))
            },
          }))
        })
      }, { threshold: 0.12 })
      try {
        observer.observe(root)
      } catch (error) {
        active = false
        rollback(error, () => observer.disconnect(), transform.restore, opacity.restore)
      }
      return () => {
        active = false
        runCleanups(
          () => observer.disconnect(),
          () => { if (frame !== undefined) context.environment.cancelAnimationFrame(frame) },
          ...controls.map((control) => () => control.cancel()),
          transform.restore,
          opacity.restore,
        )
      }
    },
  })
