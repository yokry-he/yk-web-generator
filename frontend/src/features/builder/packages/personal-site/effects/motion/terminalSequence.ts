import type { EffectControllerFactory } from '../types'
import { createLifecycleController, ownStyle, runCleanups } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      let handle: number | undefined
      let step = 0
      const textShadow = ownStyle(root, 'text-shadow')
      const caretColor = ownStyle(root, 'caret-color')
      const tick = () => {
        step = (step + 1) % 4
        const glow = (0.2 + step * 0.08).toFixed(2)
        textShadow.set(`0 0 ${4 + step * 2}px rgba(54, 211, 153, ${glow})`)
        caretColor.set('var(--personal-color-accent, #36d399)')
        handle = context.environment.setTimeout(tick, 480)
      }
      handle = context.environment.setTimeout(tick, 480)
      return () => {
        runCleanups(
          () => { if (handle !== undefined) context.environment.clearTimeout(handle) },
          textShadow.restore,
          caretColor.restore,
        )
      }
    },
  })
