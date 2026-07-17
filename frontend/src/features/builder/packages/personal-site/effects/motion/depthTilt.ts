import type { EffectControllerFactory } from '../types'
import { createLifecycleController, listen, ownStyle, rollback, runCleanups } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      const transform = ownStyle(root, 'transform')
      const transformStyle = ownStyle(root, 'transform-style')
      let frame: number | undefined
      let rotateX = 0
      let rotateY = 0
      transformStyle.set('preserve-3d')
      const schedule = () => {
        if (frame !== undefined) return
        frame = context.environment.requestAnimationFrame(() => {
          frame = undefined
          transform.set(`perspective(900px) rotateX(${rotateX}deg) rotateY(${rotateY}deg)`)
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
        rollback(error, transformStyle.restore)
      }
      let removeLeave: (() => void) | undefined
      try {
        removeLeave = listen(context, root, 'pointerleave', onLeave, { passive: true })
      } catch (error) {
        rollback(error, removeMove, transformStyle.restore)
      }
      return () => {
        runCleanups(
          removeMove,
          removeLeave,
          () => { if (frame !== undefined) context.environment.cancelAnimationFrame(frame) },
          transform.restore,
          transformStyle.restore,
        )
      }
    },
  })
