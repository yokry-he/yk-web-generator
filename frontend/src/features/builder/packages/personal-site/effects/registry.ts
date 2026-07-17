import { personalSiteComponentRegistry } from '../components/registry'
import {
  PERSONAL_EFFECT_ID_VALUES,
  type EffectCapabilities,
  type EffectControllerFactory,
  type EffectRuntime,
  type PersonalEffectDescriptor,
  type PersonalEffectId,
  type PersonalEffectRegistry,
  type ResolvedPersonalEffect,
} from './types'

export const PERSONAL_EFFECT_IDS = Object.freeze([...PERSONAL_EFFECT_ID_VALUES])

interface EffectDefinition {
  runtime: EffectRuntime
  conflicts?: readonly PersonalEffectId[]
  fallback: string
  performanceTier: 1 | 2 | 3
  requiresFinePointer?: boolean
  load: () => Promise<EffectControllerFactory>
}

const definitions: Record<PersonalEffectId, EffectDefinition> = {
  'scroll-reveal': {
    runtime: 'motion', fallback: 'Content stays visible in its natural document position.', performanceTier: 1,
    load: () => import('./motion/scrollReveal').then((module) => (context) => module.createEffect(context)),
  },
  'magnetic-pointer': {
    runtime: 'dom', fallback: 'The target remains a standard, fully operable control.', performanceTier: 1, requiresFinePointer: true,
    load: () => import('./motion/magneticPointer').then((module) => (context) => module.createEffect(context)),
  },
  'spotlight-surface': {
    runtime: 'dom', fallback: 'The surface keeps its semantic theme colors without a pointer spotlight.', performanceTier: 2, requiresFinePointer: true,
    load: () => import('./motion/spotlightSurface').then((module) => (context) => module.createEffect(context)),
  },
  'kinetic-heading': {
    runtime: 'motion', fallback: 'The complete heading remains visible as static text.', performanceTier: 1,
    load: () => import('./motion/kineticHeading').then((module) => (context) => module.createEffect(context)),
  },
  'depth-tilt': {
    runtime: 'dom', fallback: 'The card remains readable in its standard two-dimensional layout.', performanceTier: 2, requiresFinePointer: true,
    load: () => import('./motion/depthTilt').then((module) => (context) => module.createEffect(context)),
  },
  'particle-field': {
    runtime: 'webgl', conflicts: ['shader-gradient'], fallback: 'The scene poster and all descriptive content remain visible.', performanceTier: 3,
    load: () => import('./webgl/particleField').then((module) => module.loadEffect()).catch(() => staticLoader()),
  },
  'shader-gradient': {
    runtime: 'webgl', conflicts: ['particle-field'], fallback: 'The semantic theme background replaces the animated shader.', performanceTier: 3,
    load: () => import('./webgl/shaderGradient').then((module) => module.loadEffect()).catch(() => staticLoader()),
  },
  'image-distortion': {
    runtime: 'webgl', fallback: 'The original image remains visible with its accessible alternative text.', performanceTier: 2,
    load: () => import('./webgl/imageDistortion').then((module) => module.loadEffect()).catch(() => staticLoader()),
  },
  'project-orbit': {
    runtime: 'webgl', fallback: 'Projects remain available in the ordered static project grid.', performanceTier: 3,
    load: () => import('./webgl/projectOrbit').then((module) => module.loadEffect()).catch(() => staticLoader()),
  },
  'terminal-sequence': {
    runtime: 'dom', fallback: 'Terminal content remains visible without timed decoration.', performanceTier: 1,
    load: () => import('./motion/terminalSequence').then((module) => (context) => module.createEffect(context)),
  },
}

function assertPlainDenseSelection(value: readonly PersonalEffectId[]): PersonalEffectId[] {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new Error()
    const descriptors = Object.getOwnPropertyDescriptors(value)
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length')
    if (lengthDescriptor === undefined || !('value' in lengthDescriptor) ||
      !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0) throw new Error()
    const length = lengthDescriptor.value as number
    const expectedKeys = new Set<PropertyKey>(['length', ...Array.from({ length }, (_, index) => String(index))])
    if (Reflect.ownKeys(value).some((key) => !expectedKeys.has(key))) throw new Error()
    const result: PersonalEffectId[] = []
    for (let index = 0; index < length; index += 1) {
      const descriptor = descriptors[String(index)]
      if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor) ||
        typeof descriptor.value !== 'string') throw new Error()
      result.push(descriptor.value as PersonalEffectId)
    }
    // A fully validated descriptor/value walk happens before this proxy probe.
    structuredClone(value)
    return result
  } catch {
    throw new Error('invalid_effect_selection')
  }
}

function normalizedCapabilities(value: EffectCapabilities | undefined): Required<EffectCapabilities> {
  if (value === undefined) {
    return { reducedMotion: false, pointer: 'fine', hover: true, performanceTier: 3 }
  }
  try {
    if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) throw new Error()
    const allowed = new Set<PropertyKey>(['reducedMotion', 'pointer', 'hover', 'performanceTier'])
    const descriptors = Object.getOwnPropertyDescriptors(value)
    const keys = Reflect.ownKeys(value)
    if (keys.some((key) => !allowed.has(key))) throw new Error()
    for (const key of keys) {
      const descriptor = descriptors[key as keyof typeof descriptors]
      if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor) ||
        !['boolean', 'string', 'number'].includes(typeof descriptor.value)) throw new Error()
    }
    // Reject transparent proxies only after all descriptors and primitives are safe.
    structuredClone(value)
    const reducedMotion = descriptors.reducedMotion?.value ?? false
    const pointer = descriptors.pointer?.value ?? 'fine'
    const hover = descriptors.hover?.value ?? true
    const performanceTier = descriptors.performanceTier?.value ?? 3
    if (typeof reducedMotion !== 'boolean' || !['fine', 'coarse', 'none'].includes(pointer) ||
      typeof hover !== 'boolean' || ![1, 2, 3].includes(performanceTier)) throw new Error()
    return { reducedMotion, pointer, hover, performanceTier }
  } catch {
    throw new Error('invalid_capabilities')
  }
}

function frozenDescriptor(
  id: PersonalEffectId,
  compatibleComponents: readonly string[],
): PersonalEffectDescriptor {
  const definition = definitions[id]
  const descriptor: PersonalEffectDescriptor = {
    id,
    runtime: definition.runtime,
    compatibleComponents: Object.freeze([...compatibleComponents]),
    conflicts: Object.freeze([...(definition.conflicts ?? [])]),
    fallback: definition.fallback,
    performanceTier: definition.performanceTier,
    requiresFinePointer: definition.requiresFinePointer ?? false,
    load: () => definition.load(),
  }
  return Object.freeze(descriptor)
}

function cloneDescriptor(descriptor: PersonalEffectDescriptor): PersonalEffectDescriptor {
  return frozenDescriptor(descriptor.id, descriptor.compatibleComponents)
}

function staticLoader(): Promise<EffectControllerFactory> {
  return import('./motion/static').then((module) => (context) => module.createStaticEffect(context))
}

export function createPersonalEffectRegistry(): PersonalEffectRegistry {
  const compatibility = new Map(PERSONAL_EFFECT_IDS.map((id) => [id, [] as string[]]))
  const components = personalSiteComponentRegistry().list()
  const knownComponents = new Set(components.map((component) => component.type))
  for (const component of components) {
    for (const effectId of component.allowedEffects) {
      const components = compatibility.get(effectId as PersonalEffectId)
      if (components === undefined) throw new Error(`unknown_component_effect: ${component.type}/${effectId}`)
      components.push(component.type)
    }
  }
  const descriptors = new Map(PERSONAL_EFFECT_IDS.map((id) => [
    id,
    frozenDescriptor(id, compatibility.get(id)!),
  ]))

  const resolveSelection = (
    componentId: string | undefined,
    input: readonly PersonalEffectId[],
    capabilitiesInput?: EffectCapabilities,
  ): readonly ResolvedPersonalEffect[] => {
    const ids = assertPlainDenseSelection(input)
    const capabilities = normalizedCapabilities(capabilitiesInput)
    const selected = new Set<PersonalEffectId>()
    const resolved: ResolvedPersonalEffect[] = []
    for (const id of ids) {
      const descriptor = descriptors.get(id)
      if (descriptor === undefined) throw new Error(`unknown_effect: ${String(id)}`)
      if (selected.has(id)) throw new Error(`duplicate_effect: ${id}`)
      if (componentId !== undefined && !descriptor.compatibleComponents.includes(componentId)) {
        throw new Error(`incompatible_effect: ${id}/${componentId}`)
      }
      const conflict = descriptor.conflicts.find((candidate) => selected.has(candidate))
      if (conflict !== undefined) throw new Error(`effect_conflict: ${conflict}/${id}`)
      selected.add(id)
      const mode = capabilities.reducedMotion ||
        descriptor.performanceTier > capabilities.performanceTier ||
        (descriptor.requiresFinePointer && (capabilities.pointer !== 'fine' || !capabilities.hover))
        ? 'static'
        : 'enhanced'
      resolved.push(Object.freeze({
        ...cloneDescriptor(descriptor),
        mode,
        load: mode === 'static' ? () => staticLoader() : () => descriptor.load(),
      }))
    }
    return Object.freeze(resolved)
  }

  const registry: PersonalEffectRegistry = {
    list: () => Object.freeze(PERSONAL_EFFECT_IDS.map((id) => cloneDescriptor(descriptors.get(id)!))),
    get: (id) => {
      const descriptor = descriptors.get(id)
      return descriptor === undefined ? undefined : cloneDescriptor(descriptor)
    },
    resolve: (componentId, ids, capabilities) => {
      if (typeof componentId !== 'string' || componentId.trim() === '') throw new Error('invalid_component')
      if (!knownComponents.has(componentId)) throw new Error(`unknown_component: ${componentId}`)
      return resolveSelection(componentId, ids, capabilities)
    },
    resolveBackground: (ids, capabilities) => resolveSelection(undefined, ids, capabilities),
  }
  return Object.freeze(registry)
}
