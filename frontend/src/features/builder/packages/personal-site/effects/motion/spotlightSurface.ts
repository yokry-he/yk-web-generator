import type { EffectControllerFactory } from '../types'
import { createLifecycleController, listen, restoreStyle } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      const originalX = root.style.getPropertyValue('--personal-spotlight-x')
      const originalY = root.style.getPropertyValue('--personal-spotlight-y')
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
          root.style.setProperty('--personal-spotlight-x', `${x}%`)
          root.style.setProperty('--personal-spotlight-y', `${y}%`)
        })
      }
      const remove = listen(context, root, 'pointermove', onMove, { passive: true })
      return () => {
        remove()
        if (frame !== undefined) context.environment.cancelAnimationFrame(frame)
        restoreStyle(root, '--personal-spotlight-x', originalX)
        restoreStyle(root, '--personal-spotlight-y', originalY)
      }
    },
  })

