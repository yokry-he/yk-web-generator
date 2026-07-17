import type { EffectControllerFactory } from '../types'
import { createLifecycleController, listen, ownStyle, runCleanups } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      const background = ownStyle(root, 'background-image')
      let frame: number | undefined
      let x = 50
      let y = 50
      const onMove: EventListener = (event) => {
        const pointer = event as PointerEvent
        const bounds = root.getBoundingClientRect()
        x = bounds.width === 0 ? 50 : ((pointer.clientX - bounds.left) / bounds.width) * 100
        y = bounds.height === 0 ? 50 : ((pointer.clientY - bounds.top) / bounds.height) * 100
        if (frame !== undefined) return
        frame = context.environment.requestAnimationFrame(() => {
          frame = undefined
          background.set(`radial-gradient(circle at ${x}% ${y}%, #1769e038, transparent)`)
        })
      }
      const remove = listen(context, root, 'pointermove', onMove, { passive: true })
      return () => {
        runCleanups(
          remove,
          () => { if (frame !== undefined) context.environment.cancelAnimationFrame(frame) },
          background.restore,
        )
      }
    },
  })
