import type { EffectControllerFactory } from '../types'
import { createLifecycleController } from './lifecycle'

export const createEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, {
    start(root) {
      let handle: number | undefined
      let step = 0
      const tick = () => {
        step = (step + 1) % 4
        root.dataset.terminalStep = String(step)
        handle = context.environment.setTimeout(tick, 480)
      }
      handle = context.environment.setTimeout(tick, 480)
      return () => {
        if (handle !== undefined) context.environment.clearTimeout(handle)
        delete root.dataset.terminalStep
      }
    },
  })

