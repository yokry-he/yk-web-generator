import type { EffectControllerFactory } from '../types'
import { createLifecycleController } from './lifecycle'

export const createStaticEffect: EffectControllerFactory = (context) =>
  createLifecycleController(context, { start: () => () => undefined })

