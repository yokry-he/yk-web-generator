export const PERSONAL_EFFECT_ID_VALUES = Object.freeze([
  'scroll-reveal',
  'magnetic-pointer',
  'spotlight-surface',
  'kinetic-heading',
  'depth-tilt',
  'particle-field',
  'shader-gradient',
  'image-distortion',
  'project-orbit',
  'terminal-sequence',
] as const)

export type PersonalEffectId = (typeof PERSONAL_EFFECT_ID_VALUES)[number]
export type EffectRuntime = 'motion' | 'dom' | 'webgl'
export type EffectMode = 'enhanced' | 'static'
export type EffectControllerState = 'idle' | 'mounted' | 'paused' | 'disposed'

export interface EffectEnvironment {
  IntersectionObserver: new (
    callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit,
  ) => Pick<IntersectionObserver, 'observe' | 'disconnect'>
  ResizeObserver?: new (
    callback: ResizeObserverCallback,
  ) => Pick<ResizeObserver, 'observe' | 'disconnect'>
  requestAnimationFrame(callback: FrameRequestCallback): number
  cancelAnimationFrame(handle: number): void
  setTimeout(callback: () => void, delay: number): number
  clearTimeout(handle: number): void
  addEventListener(
    target: EventTarget,
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions,
  ): void
  removeEventListener(
    target: EventTarget,
    type: string,
    listener: EventListener,
    options?: EventListenerOptions,
  ): void
}

export interface EffectControllerContext {
  environment: EffectEnvironment
}

export interface EffectController {
  readonly state: EffectControllerState
  mount(root: HTMLElement): void
  pause(): void
  resume(): void
  dispose(): void
}

export type EffectControllerFactory = (
  context: EffectControllerContext,
) => EffectController

export interface PersonalEffectDescriptor {
  readonly id: PersonalEffectId
  readonly runtime: EffectRuntime
  readonly compatibleComponents: readonly string[]
  readonly conflicts: readonly PersonalEffectId[]
  readonly fallback: string
  readonly performanceTier: 1 | 2 | 3
  readonly requiresFinePointer: boolean
  load(): Promise<EffectControllerFactory>
}

export interface ResolvedPersonalEffect extends PersonalEffectDescriptor {
  readonly mode: EffectMode
}

export interface EffectCapabilities {
  reducedMotion?: boolean
  pointer?: 'fine' | 'coarse' | 'none'
  hover?: boolean
  performanceTier?: 1 | 2 | 3
}

export interface PersonalEffectRegistry {
  list(): readonly PersonalEffectDescriptor[]
  get(id: PersonalEffectId): PersonalEffectDescriptor | undefined
  resolve(
    componentId: string,
    effectIds: readonly PersonalEffectId[],
    capabilities?: EffectCapabilities,
  ): readonly ResolvedPersonalEffect[]
  resolveBackground(
    effectIds: readonly PersonalEffectId[],
    capabilities?: EffectCapabilities,
  ): readonly ResolvedPersonalEffect[]
}
