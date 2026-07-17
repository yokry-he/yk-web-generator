import type { EffectControllerFactory } from '../types'
import { createLifecycleController, listen, restoreStyle } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      const originalTransform = root.style.getPropertyValue('transform')
      const originalTransformStyle = root.style.getPropertyValue('transform-style')
      let frame: number | undefined
      let rotateX = 0
      let rotateY = 0
      root.style.transformStyle = 'preserve-3d'
      const schedule = () => {
        if (frame !== undefined) return
        frame = context.environment.requestAnimationFrame(() => {
          frame = undefined
          root.style.transform = `perspective(900px) rotateX(${rotateX}deg) rotateY(${rotateY}deg)`
        })
      }
      const onMove: EventListener = (event) => {
        const pointer = event as PointerEvent
        const bounds = root.getBoundingClientRect()
        rotateX = bounds.height === 0 ? 0 : -((pointer.clientY - bounds.top) / bounds.height - 0.5) * 4
        rotateY = bounds.width === 0 ? 0 : ((pointer.clientX - bounds.left) / bounds.width - 0.5) * 4
        schedule()
      }
      const onLeave: EventListener = () => {
        rotateX = 0
        rotateY = 0
        schedule()
      }
      let removeMove: (() => void)
      try {
        removeMove = listen(context, root, 'pointermove', onMove, { passive: true })
      } catch (error) {
        restoreStyle(root, 'transform-style', originalTransformStyle)
        throw error
      }
      let removeLeave: (() => void) | undefined
      try {
        removeLeave = listen(context, root, 'pointerleave', onLeave, { passive: true })
      } catch (error) {
        removeMove()
        restoreStyle(root, 'transform-style', originalTransformStyle)
        throw error
      }
      return () => {
        removeMove()
        removeLeave?.()
        if (frame !== undefined) context.environment.cancelAnimationFrame(frame)
        restoreStyle(root, 'transform', originalTransform)
        restoreStyle(root, 'transform-style', originalTransformStyle)
      }
    },
  })
