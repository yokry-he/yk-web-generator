import type { EffectControllerFactory } from '../types'
import { createLifecycleController, listen, restoreStyle } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      const originalTransform = root.style.getPropertyValue('transform')
      let frame: number | undefined
      let x = 0
      let y = 0
      const schedule = () => {
        if (frame !== undefined) return
        frame = context.environment.requestAnimationFrame(() => {
          frame = undefined
          root.style.transform = `translate3d(${x}px, ${y}px, 0)`
        })
      }
      const onMove: EventListener = (event) => {
        const pointer = event as PointerEvent
        const bounds = root.getBoundingClientRect()
        x = (pointer.clientX - bounds.left - bounds.width / 2) * 0.08
        y = (pointer.clientY - bounds.top - bounds.height / 2) * 0.08
        schedule()
      }
      const onLeave: EventListener = () => {
        x = 0
        y = 0
        schedule()
      }
      const removeMove = listen(context, root, 'pointermove', onMove, { passive: true })
      let removeLeave: (() => void) | undefined
      try {
        removeLeave = listen(context, root, 'pointerleave', onLeave, { passive: true })
      } catch (error) {
        removeMove()
        throw error
      }
      return () => {
        removeMove()
        removeLeave?.()
        if (frame !== undefined) context.environment.cancelAnimationFrame(frame)
        restoreStyle(root, 'transform', originalTransform)
      }
    },
  })

