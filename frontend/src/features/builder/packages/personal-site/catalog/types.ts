import type { BuilderJsonValue } from '../../../core/types'
import type { ComponentPropertySchema } from '../../../core/registry'
import { assertPersistedBuilderShape } from '../../../core/validation'

export const SEMANTIC_THEME_TOKENS = [
  'colorCanvas',
  'colorSurface',
  'colorElevated',
  'colorText',
  'colorMuted',
  'colorBorder',
  'colorAccent',
  'colorFocus',
  'fontDisplay',
  'fontBody',
  'fontMono',
  'typeScale',
  'spaceScale',
  'spaceXs',
  'spaceSm',
  'spaceMd',
  'spaceLg',
  'spaceXl',
  'containerContent',
  'containerWide',
  'radiusControl',
  'radiusCard',
  'radiusPill',
  'borderWidth',
  'borderStyle',
  'shadowCard',
  'shadowElevated',
  'shadowFocus',
  'cardPadding',
  'cardGap',
  'cardBackdropFilter',
  'imageRadius',
  'imageFilter',
  'imageAspectRatio',
  'motionDuration',
  'motionIntensity',
] as const

export type SemanticThemeToken = (typeof SEMANTIC_THEME_TOKENS)[number]

export interface IdentityPresetDescriptor {
  id: 'technical-leader' | 'indie-maker' | 'design-engineer'
  name: string
  content: Record<string, BuilderJsonValue>
}

export interface PageDescriptor {
  key:
    | 'home'
    | 'resume'
    | 'projects'
    | 'project-detail'
    | 'gallery'
    | 'notes'
    | 'about'
    | 'contact'
  route: string
  title: string
}

export interface PersonalThemeDescriptor {
  id: string
  name: string
  mode: 'light' | 'dark'
  tokens: Record<SemanticThemeToken, string>
  motionScale: number
  backgroundEffect: string | null
}

export interface PersonalEffectDescriptor {
  id: string
  runtime: 'motion' | 'dom' | 'webgl'
  compatibleComponents: string[]
  conflicts: string[]
  fallback: string
  performanceTier: 1 | 2 | 3
}

export type PersonalPropertySchema = ComponentPropertySchema

export interface PersonalSiteCatalog {
  packageId: 'personal-site'
  packageVersion: string
  presets: IdentityPresetDescriptor[]
  pages: PageDescriptor[]
  themes: PersonalThemeDescriptor[]
  effects: PersonalEffectDescriptor[]
}

export interface PersonalSiteCatalogValidationContext {
  knownComponentIds: ReadonlySet<string>
  allowedEffectsByComponent: ReadonlyMap<string, readonly string[]>
}

const CATALOG_FIELDS = [
  'packageId',
  'packageVersion',
  'presets',
  'pages',
  'themes',
  'effects',
] as const
const PRESET_FIELDS = ['id', 'name', 'content'] as const
const PAGE_FIELDS = ['key', 'route', 'title'] as const
const THEME_FIELDS = [
  'id',
  'name',
  'mode',
  'tokens',
  'motionScale',
  'backgroundEffect',
] as const
const EFFECT_FIELDS = [
  'id',
  'runtime',
  'compatibleComponents',
  'conflicts',
  'fallback',
  'performanceTier',
] as const
const PRESET_IDS = new Set([
  'technical-leader',
  'indie-maker',
  'design-engineer',
])
const PAGE_KEYS = new Set([
  'home',
  'resume',
  'projects',
  'project-detail',
  'gallery',
  'notes',
  'about',
  'contact',
])
const EFFECT_RUNTIMES = new Set(['motion', 'dom', 'webgl'])
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

function exactRecord(
  value: unknown,
  fields: readonly string[],
  context: string,
): asserts value is Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  ) {
    throw new Error(`${context} must be a plain object`)
  }
  const allowed = new Set(fields)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) {
      throw new Error(`${context} has unknown field ${String(key)}`)
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (
      descriptor === undefined ||
      !Object.hasOwn(descriptor, 'value') ||
      descriptor.enumerable !== true
    ) {
      throw new Error(`${context}.${key} must be an enumerable data property`)
    }
  }
  for (const field of fields) {
    if (!Object.hasOwn(value, field)) {
      throw new Error(`${context} is missing field ${field}`)
    }
  }
}

function nonEmptyString(value: unknown, context: string): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${context} must be a non-empty string`)
  }
}

function exactStringArray(value: unknown, context: string): string[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new Error(`${context} must be an array of non-empty strings`)
  }
  let descriptors: Record<string, PropertyDescriptor>
  let keys: (string | symbol)[]
  try {
    descriptors = Object.getOwnPropertyDescriptors(value)
    keys = Reflect.ownKeys(value)
  } catch {
    throw new Error(`${context} cannot be inspected safely`)
  }
  const output: string[] = []
  for (const key of keys) {
    if (key === 'length') continue
    if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length) {
      throw new Error(`${context} has an invalid index`)
    }
    const descriptor = descriptors[key]!
    if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new Error(`${context}[${key}] must be an enumerable data property`)
    }
    if (typeof descriptor.value !== 'string' || descriptor.value.trim() === '') {
      throw new Error(`${context} must be an array of non-empty strings`)
    }
    output[Number(key)] = descriptor.value
  }
  if (Object.keys(output).length !== value.length) {
    throw new Error(`${context} must be a dense array`)
  }
  if (new Set(output).size !== output.length) {
    throw new Error(`${context} contains duplicate IDs`)
  }
  return output
}

function uniqueId(id: string, ids: Set<string>, context: string): void {
  if (ids.has(id)) throw new Error(`duplicate ${context} ID ${id}`)
  ids.add(id)
}

const SET_VALUES = Set.prototype.values
const SET_HAS = Set.prototype.has
const MAP_ENTRIES = Map.prototype.entries
const MAP_GET = Map.prototype.get
const MAP_HAS = Map.prototype.has

function rejectCollectionOwnProperties(value: object, context: string): void {
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Reflect.ownKeys(descriptors).length !== 0) {
    throw new Error(`${context} must not define own properties`)
  }
}

function snapshotValidationContext(
  value: unknown,
): {
  knownComponentIds: Set<string>
  allowedEffectsByComponent: Map<string, string[]>
} {
  try {
    exactRecord(
      value,
      ['knownComponentIds', 'allowedEffectsByComponent'],
      'personal-site catalog validation context',
    )
    const fields = Object.getOwnPropertyDescriptors(value)
    const knownInput = fields.knownComponentIds!.value as unknown
    const contractsInput = fields.allowedEffectsByComponent!.value as unknown
    if (!(knownInput instanceof Set) || Object.getPrototypeOf(knownInput) !== Set.prototype) {
      throw new Error('knownComponentIds must be a standard Set')
    }
    if (!(contractsInput instanceof Map) || Object.getPrototypeOf(contractsInput) !== Map.prototype) {
      throw new Error('allowedEffectsByComponent must be a standard Map')
    }
    rejectCollectionOwnProperties(knownInput, 'knownComponentIds')
    rejectCollectionOwnProperties(contractsInput, 'allowedEffectsByComponent')

    const knownComponentIds = new Set<string>()
    for (const componentId of SET_VALUES.call(knownInput)) {
      if (!SET_HAS.call(knownInput, componentId)) {
        throw new Error('knownComponentIds changed during validation')
      }
      nonEmptyString(componentId, 'known component ID')
      knownComponentIds.add(componentId)
    }

    const allowedEffectsByComponent = new Map<string, string[]>()
    for (const [componentId, allowedEffects] of MAP_ENTRIES.call(contractsInput)) {
      if (!MAP_HAS.call(contractsInput, componentId) || !Object.is(MAP_GET.call(contractsInput, componentId), allowedEffects)) {
        throw new Error('allowedEffectsByComponent changed during validation')
      }
      nonEmptyString(componentId, 'component effect contract ID')
      allowedEffectsByComponent.set(
        componentId,
        exactStringArray(allowedEffects, `component ${componentId} allowedEffects`),
      )
    }

    for (const componentId of knownComponentIds) {
      if (!allowedEffectsByComponent.has(componentId)) {
        throw new Error(`missing effect contract for component ${componentId}`)
      }
    }
    for (const componentId of allowedEffectsByComponent.keys()) {
      if (!knownComponentIds.has(componentId)) {
        throw new Error(`component effect contract references unknown component ${componentId}`)
      }
    }
    return { knownComponentIds, allowedEffectsByComponent }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown collection error'
    throw new Error(`Invalid personal-site catalog validation context: ${reason}`)
  }
}

/**
 * Fails closed when package metadata drifts from the trusted catalog protocol.
 * Callers must provide the complete component/effect contract so compatibility
 * is always checked in both directions during package bootstrapping.
 */
export function validatePersonalSiteCatalog(
  value: unknown,
  context: PersonalSiteCatalogValidationContext,
): asserts value is PersonalSiteCatalog {
  const { knownComponentIds, allowedEffectsByComponent } =
    snapshotValidationContext(context)
  exactRecord(value, CATALOG_FIELDS, 'personal-site catalog')
  if (value.packageId !== 'personal-site') {
    throw new Error('personal-site catalog requires packageId personal-site')
  }
  if (typeof value.packageVersion !== 'string' || !SEMVER.test(value.packageVersion)) {
    throw new Error('personal-site catalog requires a semantic package version')
  }
  if (!Array.isArray(value.presets) || !Array.isArray(value.pages) || !Array.isArray(value.themes) || !Array.isArray(value.effects)) {
    throw new Error('personal-site catalog collections must be arrays')
  }

  const presetIds = new Set<string>()
  for (const entry of value.presets) {
    exactRecord(entry, PRESET_FIELDS, 'preset descriptor')
    nonEmptyString(entry.id, 'preset id')
    if (!PRESET_IDS.has(entry.id)) throw new Error(`unknown preset ID ${entry.id}`)
    uniqueId(entry.id, presetIds, 'preset')
    nonEmptyString(entry.name, `preset ${entry.id} name`)
    if (typeof entry.content !== 'object' || entry.content === null || Array.isArray(entry.content)) {
      throw new Error(`preset ${entry.id} content must be an object`)
    }
    assertPersistedBuilderShape(entry.content, 'json')
  }

  const pageKeys = new Set<string>()
  const pageRoutes = new Set<string>()
  for (const entry of value.pages) {
    exactRecord(entry, PAGE_FIELDS, 'page descriptor')
    nonEmptyString(entry.key, 'page key')
    if (!PAGE_KEYS.has(entry.key)) throw new Error(`unknown page key ${entry.key}`)
    uniqueId(entry.key, pageKeys, 'page')
    nonEmptyString(entry.route, `page ${entry.key} route`)
    if (!entry.route.startsWith('/')) throw new Error(`page ${entry.key} route must start with /`)
    uniqueId(entry.route, pageRoutes, 'page route')
    nonEmptyString(entry.title, `page ${entry.key} title`)
  }

  const effectIds = new Set<string>()
  for (const entry of value.effects) {
    exactRecord(entry, EFFECT_FIELDS, 'effect descriptor')
    nonEmptyString(entry.id, 'effect id')
    uniqueId(entry.id, effectIds, 'effect')
  }

  for (const entry of value.effects) {
    if (!EFFECT_RUNTIMES.has(entry.runtime as string)) {
      throw new Error(`effect ${entry.id} has invalid runtime`)
    }
    const compatible = exactStringArray(entry.compatibleComponents, `effect ${entry.id} compatibleComponents`)
    for (const componentId of compatible) {
      if (!knownComponentIds.has(componentId)) {
        throw new Error(`effect ${entry.id} references unknown component ${componentId}`)
      }
      const allowedEffects = allowedEffectsByComponent.get(componentId)!
      if (!allowedEffects.includes(entry.id)) {
        throw new Error(`component ${componentId} does not allow effect ${entry.id}`)
      }
    }
    const conflicts = exactStringArray(entry.conflicts, `effect ${entry.id} conflicts`)
    for (const conflict of conflicts) {
      if (conflict === entry.id) throw new Error(`effect ${entry.id} cannot conflict with itself`)
      if (!effectIds.has(conflict)) throw new Error(`effect ${entry.id} references unknown conflict ${conflict}`)
    }
    if (typeof entry.fallback !== 'string' || entry.fallback.trim() === '') {
      throw new Error(`effect ${entry.id} requires a fallback`)
    }
    if (![1, 2, 3].includes(entry.performanceTier as number)) {
      throw new Error(`effect ${entry.id} has invalid performance tier`)
    }
  }

  const effectsById = new Map(
    value.effects.map((effect) => [effect.id, effect] as const),
  )
  for (const [componentId, allowedEffects] of allowedEffectsByComponent) {
    for (const effectId of allowedEffects) {
      const effect = effectsById.get(effectId)
      if (effect === undefined) {
        throw new Error(`component ${componentId} allows unknown catalog effect ${effectId}`)
      }
      if (!effect.compatibleComponents.includes(componentId)) {
        throw new Error(`effect ${effectId} does not declare compatible component ${componentId}`)
      }
    }
  }

  const themeIds = new Set<string>()
  for (const entry of value.themes) {
    exactRecord(entry, THEME_FIELDS, 'theme descriptor')
    nonEmptyString(entry.id, 'theme id')
    uniqueId(entry.id, themeIds, 'theme')
    nonEmptyString(entry.name, `theme ${entry.id} name`)
    if (entry.mode !== 'light' && entry.mode !== 'dark') {
      throw new Error(`theme ${entry.id} has invalid mode`)
    }
    if (typeof entry.tokens !== 'object' || entry.tokens === null || Array.isArray(entry.tokens)) {
      throw new Error(`theme ${entry.id} tokens must be a plain object`)
    }
    // Text contrast is the first actionable completeness failure surfaced to
    // package authors; the remaining tokens retain canonical catalog order.
    const validationOrder: readonly SemanticThemeToken[] = [
      'colorText',
      ...SEMANTIC_THEME_TOKENS.filter((token) => token !== 'colorText'),
    ]
    for (const token of validationOrder) {
      if (!Object.hasOwn(entry.tokens, token)) {
        throw new Error(`theme ${entry.id} is missing semantic token ${token}`)
      }
    }
    exactRecord(entry.tokens, SEMANTIC_THEME_TOKENS, `theme ${entry.id} tokens`)
    for (const token of SEMANTIC_THEME_TOKENS)
      nonEmptyString(entry.tokens[token], `theme ${entry.id} semantic token ${token}`)
    if (typeof entry.motionScale !== 'number' || !Number.isFinite(entry.motionScale) || entry.motionScale < 0) {
      throw new Error(`theme ${entry.id} has invalid motion scale`)
    }
    if (entry.backgroundEffect !== null) {
      nonEmptyString(entry.backgroundEffect, `theme ${entry.id} backgroundEffect`)
      if (!effectIds.has(entry.backgroundEffect)) {
        throw new Error(`theme ${entry.id} references unknown background effect ${entry.backgroundEffect}`)
      }
    }
  }
}
