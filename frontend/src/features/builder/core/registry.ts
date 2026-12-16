import { isInlineImage } from './inlineImage'
import type { BuilderNodeKind } from './types'

export interface ComponentSlotDescriptor {
  accepts: string[]
  min: number
  max?: number
}

export type ComponentPropertySchema =
  | { kind: 'text'; required: boolean; maxLength: number }
  | { kind: 'number'; min: number; max: number }
  | { kind: 'boolean' }
  | { kind: 'enum'; values: string[] }
  | {
      kind: 'asset'
      kinds: Array<'image' | 'video' | 'svg' | 'model' | 'hdr'>
    }
  | { kind: 'object'; fields: Record<string, ComponentPropertySchema> }
  | { kind: 'list'; maxItems: number; item: ComponentPropertySchema }

export interface ComponentAccessibilityDescriptor {
  label: string
  requiresAltText: boolean
  keyboardOperable: boolean
}

export interface ComponentEffectDescriptor {
  id: string
  conflicts: string[]
}

export type CanonicalAssetKind = 'image' | 'video' | 'model' | 'hdr'
export interface AssetDescriptor { id: string; path: string; kind: string }
export interface AssetResolver { resolveAsset(value: string): AssetDescriptor | undefined }

/** SVG is an image media subtype; legacy `svg` schemas remain compatible. */
export function canonicalAssetKind(kind: string): CanonicalAssetKind | undefined {
  if (kind === 'svg' || kind === 'image/svg+xml') return 'image'
  if (kind === 'image' || kind === 'video' || kind === 'model' || kind === 'hdr') return kind
  return undefined
}

export function assetKindCompatible(schemaKinds: readonly string[], descriptorKind: string): boolean {
  const canonical = canonicalAssetKind(descriptorKind)
  return canonical !== undefined && schemaKinds.some((kind) => canonicalAssetKind(kind) === canonical)
}

export function resolveTrustedAsset(
  assets: readonly AssetDescriptor[],
  value: string,
): AssetDescriptor | undefined {
  return assets.find((asset) => asset.id === value || asset.path === value)
}

/**
 * Describes one exact, versioned builder component contract.
 *
 * Parent and slot compatibility is expressed with component type names rather
 * than node kinds so the registry remains the single source of placement rules.
 */
export interface ComponentDescriptor {
  type: string
  version: number
  nodeKind: BuilderNodeKind
  allowedParents: string[]
  slots: Record<string, ComponentSlotDescriptor>
  defaultProps: Record<string, unknown>
  propertySchemas: Record<string, ComponentPropertySchema>
  allowedEffects: string[]
  accessibility: ComponentAccessibilityDescriptor
  performanceTier: 1 | 2 | 3
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const COMPONENT_FIELDS = new Set([
  'type', 'version', 'nodeKind', 'allowedParents', 'slots', 'defaultProps',
  'propertySchemas', 'allowedEffects', 'accessibility', 'performanceTier',
])
const SLOT_FIELDS = new Set(['accepts', 'min', 'max'])
const EFFECT_FIELDS = new Set(['id', 'conflicts'])
const ACCESSIBILITY_FIELDS = new Set([
  'label', 'requiresAltText', 'keyboardOperable',
])
const PROPERTY_SCHEMA_FIELDS = new Set([
  'kind', 'required', 'maxLength', 'min', 'max', 'values', 'kinds',
  'fields', 'maxItems', 'item',
])
const MAX_PROPERTY_SCHEMA_DEPTH = 8
export const MAX_PROPERTY_OBJECT_FIELDS = 100

const ECMASCRIPT_WHITESPACE_CODE_POINTS = new Set([
  0x0009, 0x000a, 0x000b, 0x000c, 0x000d, 0x0020, 0x00a0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007,
  0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
  0xfeff,
])

/** Matches ECMAScript String trim semantics without depending on host Unicode tables. */
function hasECMAScriptNonWhitespace(value: string): boolean {
  for (const character of value) {
    if (!ECMASCRIPT_WHITESPACE_CODE_POINTS.has(character.codePointAt(0)!)) return true
  }
  return false
}

/** Reads only enumerable own data properties and never invokes accessors. */
function exactDataRecord(
  value: unknown,
  context: string,
  allowed: ReadonlySet<string> | undefined,
  required: readonly string[] = allowed === undefined ? [] : [...allowed],
): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Invalid ${context}: expected a plain object`)

  let prototype: object | null
  let descriptors: PropertyDescriptorMap
  let keys: (string | symbol)[]
  try {
    prototype = Object.getPrototypeOf(value)
    descriptors = Object.getOwnPropertyDescriptors(value)
    keys = Reflect.ownKeys(value)
  } catch {
    throw new Error(`Invalid ${context}: cannot be inspected safely`)
  }
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error(`Invalid ${context}: expected a plain object`)
  }

  const snapshot: Record<string, unknown> = Object.create(null)
  for (const key of keys) {
    if (typeof key !== 'string') throw new Error(`Invalid ${context}: symbol keys are not allowed`)
    if (allowed !== undefined && DANGEROUS_OBJECT_KEYS.has(key)) throw new Error(`Invalid ${context}: dangerous key ${key}`)
    if (allowed !== undefined && !allowed.has(key)) throw new Error(`Invalid ${context}: unknown field ${key}`)
    const property = descriptors[key]!
    if (!Object.hasOwn(property, 'value') || property.enumerable !== true) {
      throw new Error(`Invalid ${context}.${key}: expected an enumerable data property`)
    }
    defineOwnDataProperty(snapshot, key, property.value)
  }
  for (const field of required) {
    if (!Object.hasOwn(snapshot, field)) throw new Error(`Invalid ${context}: missing field ${field}`)
  }
  return snapshot
}

function defineOwnDataProperty(
  target: object,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  })
}

function explicitRecord<T extends object>(_source: object, fields: T): T {
  const output = Object.create(null) as T
  for (const [key, value] of Object.entries(fields)) {
    defineOwnDataProperty(output, key, value)
  }
  return output
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

function isPositiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0
}

const DANGEROUS_OBJECT_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
])

function invalidDefaultProps(context: string, reason: string): never {
  throw new Error(`Invalid defaultProps for ${context}: ${reason}`)
}

/**
 * Verifies the persistence-safe value domain without invoking accessors or
 * recursing through attacker-controlled depth.
 */
function assertJsonCompatibleValue(value: unknown, context: string): void {
  type WorkItem =
    | { phase: 'enter'; value: unknown; path: string }
    | { phase: 'leave'; value: object }

  const active = new WeakSet<object>()
  const validated = new WeakSet<object>()
  const work: WorkItem[] = [{ phase: 'enter', value, path: '$' }]

  while (work.length > 0) {
    const item = work.pop()!
    if (item.phase === 'leave') {
      active.delete(item.value)
      validated.add(item.value)
      continue
    }

    const candidate = item.value
    if (
      candidate === null ||
      typeof candidate === 'string' ||
      typeof candidate === 'boolean'
    ) {
      continue
    }
    if (typeof candidate === 'number') {
      if (!Number.isFinite(candidate)) {
        invalidDefaultProps(context, `${item.path} must be a finite number`)
      }
      continue
    }
    if (typeof candidate !== 'object') {
      invalidDefaultProps(
        context,
        `${item.path} contains unsupported type ${typeof candidate}`,
      )
    }
    if (active.has(candidate)) {
      invalidDefaultProps(context, `${item.path} contains a cycle`)
    }
    if (validated.has(candidate)) {
      continue
    }

    let prototype: object | null
    let descriptors: PropertyDescriptorMap
    let keys: (string | symbol)[]
    try {
      prototype = Object.getPrototypeOf(candidate)
      descriptors = Object.getOwnPropertyDescriptors(candidate)
      keys = Reflect.ownKeys(candidate)
    } catch {
      invalidDefaultProps(context, `${item.path} cannot be inspected safely`)
    }

    active.add(candidate)
    work.push({ phase: 'leave', value: candidate })

    if (Array.isArray(candidate)) {
      if (prototype !== Array.prototype) {
        invalidDefaultProps(context, `${item.path} must be a plain array`)
      }
      const indexes: string[] = []
      for (const key of keys) {
        if (typeof key !== 'string') {
          invalidDefaultProps(context, `${item.path} contains a symbol key`)
        }
        if (key === 'length') {
          continue
        }
        const index = Number(key)
        if (
          !Number.isSafeInteger(index) ||
          index < 0 ||
          index >= candidate.length ||
          String(index) !== key
        ) {
          invalidDefaultProps(
            context,
            `${item.path} contains non-index property ${key}`,
          )
        }
        indexes.push(key)
      }
      if (indexes.length !== candidate.length) {
        invalidDefaultProps(context, `${item.path} must be a dense array`)
      }
      for (const key of indexes) {
        const property = descriptors[key]!
        if (!('value' in property) || property.enumerable !== true) {
          invalidDefaultProps(
            context,
            `${item.path}[${key}] must be a data property`,
          )
        }
        work.push({
          phase: 'enter',
          value: property.value,
          path: `${item.path}[${key}]`,
        })
      }
      continue
    }

    if (prototype !== Object.prototype && prototype !== null) {
      invalidDefaultProps(context, `${item.path} must be a plain object`)
    }
    for (const key of keys) {
      if (typeof key !== 'string') {
        invalidDefaultProps(context, `${item.path} contains a symbol key`)
      }
      const property = descriptors[key]!
      if (!('value' in property) || property.enumerable !== true) {
        invalidDefaultProps(
          context,
          `${item.path}.${key} must be a data property`,
        )
      }
      work.push({
        phase: 'enter',
        value: property.value,
        path: `${item.path}.${key}`,
      })
    }
  }
}

const BUILDER_NODE_KINDS = new Set<unknown>([
  'page-root',
  'section',
  'container',
  'grid',
  'stack',
  'slot',
  'component',
] satisfies BuilderNodeKind[])

export function assertComponentDescriptor(descriptor: ComponentDescriptor): void {
  validatedComponentDescriptor(descriptor)
}

function stringList(
  value: unknown,
  context: string,
  duplicateMessage?: (value: string) => string,
): string[] {
  assertJsonCompatibleValue(value, context)
  if (!Array.isArray(value) || !value.every(isNonEmptyString)) {
    throw new Error(`Invalid ${context}: expected an array of non-empty strings`)
  }
  const seen = new Set<string>()
  for (const entry of value) {
    if (seen.has(entry)) {
      throw new Error(duplicateMessage?.(entry) ?? `Invalid ${context}: duplicate value`)
    }
    seen.add(entry)
  }
  return [...value]
}

function validatedPropertySchema(
  value: unknown,
  property: string,
  componentId: string,
  depth = 0,
): ComponentPropertySchema {
  const context = `property schema ${property} for ${componentId}`
  if (depth > MAX_PROPERTY_SCHEMA_DEPTH) {
    throw new Error(`Invalid ${context}: maximum schema depth exceeded`)
  }
  const broad = exactDataRecord(value, context, PROPERTY_SCHEMA_FIELDS, ['kind'])
  switch (broad.kind) {
    case 'text': {
      const schema = exactDataRecord(value, context, new Set(['kind', 'required', 'maxLength']))
      if (typeof schema.required !== 'boolean' || !isPositiveSafeInteger(schema.maxLength)) {
        throw new Error(`Invalid text ${context}`)
      }
      return explicitRecord(schema, { kind: 'text' as const, required: schema.required, maxLength: schema.maxLength })
    }
    case 'number': {
      const schema = exactDataRecord(value, context, new Set(['kind', 'min', 'max']))
      if (typeof schema.min !== 'number' || typeof schema.max !== 'number' || !Number.isFinite(schema.min) || !Number.isFinite(schema.max) || schema.min > schema.max) {
        throw new Error(`Invalid number ${context}`)
      }
      return explicitRecord(schema, { kind: 'number' as const, min: schema.min, max: schema.max })
    }
    case 'boolean':
      exactDataRecord(value, context, new Set(['kind']))
      return explicitRecord(broad, { kind: 'boolean' as const })
    case 'enum': {
      const schema = exactDataRecord(value, context, new Set(['kind', 'values']))
      const values = stringList(schema.values, `${context} values`)
      if (values.length === 0) throw new Error(`Invalid enum ${context}`)
      return explicitRecord(schema, { kind: 'enum' as const, values })
    }
    case 'asset': {
      const schema = exactDataRecord(value, context, new Set(['kind', 'kinds']))
      const kinds = stringList(schema.kinds, `${context} kinds`)
      const allowedKinds = new Set(['image', 'video', 'svg', 'model', 'hdr'])
      if (kinds.length === 0 || !kinds.every((kind) => allowedKinds.has(kind))) {
        throw new Error(`Invalid asset ${context}`)
      }
      return explicitRecord(schema, { kind: 'asset' as const, kinds: kinds as Array<'image' | 'video' | 'svg' | 'model' | 'hdr'> })
    }
    case 'object': {
      const schema = exactDataRecord(value, context, new Set(['kind', 'fields']))
      const source = exactDataRecord(schema.fields, `${context} fields`, undefined)
      const fieldCount = Object.keys(source).length
      if (fieldCount === 0 || fieldCount > MAX_PROPERTY_OBJECT_FIELDS) {
        throw new Error(`Invalid object ${context}: fields must contain between 1 and ${MAX_PROPERTY_OBJECT_FIELDS} entries`)
      }
      const fields: Record<string, ComponentPropertySchema> = Object.create(null)
      for (const [field, fieldSchema] of Object.entries(source)) {
        if (!isNonEmptyString(field)) throw new Error(`Invalid object ${context}: field name cannot be empty`)
        defineOwnDataProperty(
          fields,
          field,
          validatedPropertySchema(fieldSchema, `${property}.${field}`, componentId, depth + 1),
        )
      }
      return explicitRecord(schema, { kind: 'object' as const, fields })
    }
    case 'list': {
      const schema = exactDataRecord(value, context, new Set(['kind', 'maxItems', 'item']))
      if (!isPositiveSafeInteger(schema.maxItems) || schema.maxItems > 1_000) {
        throw new Error(`Invalid list ${context}: maxItems must be between 1 and 1000`)
      }
      return explicitRecord(schema, {
        kind: 'list' as const,
        maxItems: schema.maxItems,
        item: validatedPropertySchema(schema.item, `${property}[]`, componentId, depth + 1),
      })
    }
    default:
      throw new Error(`Invalid property schema kind for ${componentId}.${property}`)
  }
}

function validatedComponentDescriptor(value: unknown): ComponentDescriptor {
  const descriptor = exactDataRecord(value, 'component descriptor', COMPONENT_FIELDS)
  if (!isNonEmptyString(descriptor.type)) {
    throw new Error(
      'Invalid component descriptor type: expected a non-empty string',
    )
  }
  if (!isPositiveSafeInteger(descriptor.version)) {
    throw new Error(
      `Invalid component descriptor version for ${descriptor.type}: expected a positive safe integer`,
    )
  }
  if (!BUILDER_NODE_KINDS.has(descriptor.nodeKind)) {
    throw new Error(
      `Invalid nodeKind for ${descriptor.type}@${descriptor.version}: expected a supported builder node kind`,
    )
  }
  const componentId = `${descriptor.type}@${descriptor.version}`
  const allowedParents = stringList(
    descriptor.allowedParents,
    `allowedParents for ${componentId}`,
    (parent) => `Duplicate allowed parent ${parent} for ${componentId}`,
  )
  const slotsSource = exactDataRecord(descriptor.slots, `slots for ${componentId}`, undefined)
  const slots: Record<string, ComponentSlotDescriptor> = Object.create(null)
  for (const [slotName, rawSlot] of Object.entries(slotsSource)) {
    if (!isNonEmptyString(slotName)) {
      throw new Error(`Invalid slot name for ${componentId}: expected a non-empty string`)
    }
    const slotValue = exactDataRecord(rawSlot, `slot ${slotName} for ${componentId}`, SLOT_FIELDS, ['accepts', 'min'])
    const accepts = stringList(
      slotValue.accepts,
      `accepted types for ${componentId} slot ${slotName}`,
      (accepted) => `Duplicate accepted type ${accepted} for ${componentId} slot ${slotName}`,
    )
    if (!isNonNegativeSafeInteger(slotValue.min)) {
      throw new Error(
        `Invalid minimum for ${componentId} slot ${slotName}: expected a non-negative safe integer`,
      )
    }
    if (
      slotValue.max !== undefined &&
      (!isNonNegativeSafeInteger(slotValue.max) || slotValue.max < slotValue.min)
    ) {
      throw new Error(
        `Invalid maximum for ${componentId} slot ${slotName}: expected a safe integer greater than or equal to min`,
      )
    }
    const slot = explicitRecord(slotValue, { accepts, min: slotValue.min }) as ComponentSlotDescriptor
    if (slotValue.max !== undefined) defineOwnDataProperty(slot, 'max', slotValue.max)
    defineOwnDataProperty(slots, slotName, slot)
  }

  const defaultPropsSource = exactDataRecord(descriptor.defaultProps, `defaultProps for ${componentId}`, undefined)
  assertJsonCompatibleValue(defaultPropsSource, componentId)
  const defaultProps = cloneJsonCompatibleValue(defaultPropsSource)
  const propertySchemaSource = exactDataRecord(descriptor.propertySchemas, `propertySchemas for ${componentId}`, undefined)
  const propertySchemas: Record<string, ComponentPropertySchema> = Object.create(null)
  for (const [property, rawSchema] of Object.entries(propertySchemaSource)) {
    if (!isNonEmptyString(property)) throw new Error(`Invalid property name for ${componentId}`)
    defineOwnDataProperty(
      propertySchemas,
      property,
      validatedPropertySchema(rawSchema, property, componentId),
    )
  }
  for (const property of Object.keys(defaultProps)) {
    const schema = propertySchemas[property]
    if (schema === undefined) throw new Error(`Default property ${property} is not declared by ${componentId}`)
    if (!componentPropertyValueMatches(schema, defaultProps[property])) throw new Error(`Default property ${property} is invalid for ${componentId}`)
  }
  for (const [property, schema] of Object.entries(propertySchemas)) {
    if (schema.kind === 'text' && schema.required && !Object.hasOwn(defaultProps, property)) {
      throw new Error(`Required property ${property} has no default for ${componentId}`)
    }
  }

  const allowedEffects = stringList(descriptor.allowedEffects, `allowedEffects for ${componentId}`)
  const accessibilitySource = exactDataRecord(descriptor.accessibility, `accessibility for ${componentId}`, ACCESSIBILITY_FIELDS)
  if (!isNonEmptyString(accessibilitySource.label) || typeof accessibilitySource.requiresAltText !== 'boolean' || typeof accessibilitySource.keyboardOperable !== 'boolean') {
    throw new Error(`Invalid accessibility metadata for ${componentId}`)
  }
  if (![1, 2, 3].includes(descriptor.performanceTier as number)) throw new Error(`Invalid performance tier for ${componentId}`)

  return {
    type: descriptor.type,
    version: descriptor.version,
    nodeKind: descriptor.nodeKind as BuilderNodeKind,
    allowedParents,
    slots,
    defaultProps,
    propertySchemas,
    allowedEffects,
    accessibility: explicitRecord(accessibilitySource, {
      label: accessibilitySource.label,
      requiresAltText: accessibilitySource.requiresAltText,
      keyboardOperable: accessibilitySource.keyboardOperable,
    }),
    performanceTier: descriptor.performanceTier as 1 | 2 | 3,
  }
}

export function componentPropertyValueMatches(
  schema: ComponentPropertySchema,
  value: unknown,
  assets?: AssetResolver,
): boolean {
  const work: Array<{ schema: ComponentPropertySchema; value: unknown }> = [
    { schema, value },
  ]
  while (work.length > 0) {
    const current = work.pop()!
    switch (current.schema.kind) {
      case 'text':
        if (typeof current.value !== 'string' || current.value.length > current.schema.maxLength || (current.schema.required && !hasECMAScriptNonWhitespace(current.value))) return false
        break
      case 'number':
        if (typeof current.value !== 'number' || !Number.isFinite(current.value) || current.value < current.schema.min || current.value > current.schema.max) return false
        break
      case 'boolean':
        if (typeof current.value !== 'boolean') return false
        break
      case 'enum':
        if (typeof current.value !== 'string' || !current.schema.values.includes(current.value)) return false
        break
      case 'asset': {
        if (typeof current.value !== 'string' || !hasECMAScriptNonWhitespace(current.value)) return false
        if (assets !== undefined) {
          if (current.schema.kinds.includes('image') && isInlineImage(current.value)) break
          const descriptor = assets.resolveAsset(current.value)
          if (descriptor === undefined || !assetKindCompatible(current.schema.kinds, descriptor.kind)) return false
        }
        break
      }
      case 'object': {
        if (typeof current.value !== 'object' || current.value === null) return false
        let prototype: object | null
        let descriptors: Record<string, PropertyDescriptor>
        let keys: (string | symbol)[]
        try {
          if (Array.isArray(current.value)) return false
          prototype = Object.getPrototypeOf(current.value)
          descriptors = Object.getOwnPropertyDescriptors(current.value) as Record<string, PropertyDescriptor>
          keys = Reflect.ownKeys(descriptors)
        } catch {
          return false
        }
        if (prototype !== Object.prototype && prototype !== null) return false
        for (const key of keys) {
          if (typeof key !== 'string' || !Object.hasOwn(current.schema.fields, key)) return false
          const descriptor = descriptors[key]!
          if (!('value' in descriptor) || descriptor.enumerable !== true) return false
          work.push({ schema: current.schema.fields[key]!, value: descriptor.value })
        }
        for (const [field, fieldSchema] of Object.entries(current.schema.fields)) {
          if (fieldSchema.kind === 'text' && fieldSchema.required && !Object.hasOwn(descriptors, field)) return false
        }
        break
      }
      case 'list': {
        let prototype: object | null
        let descriptors: Record<string, PropertyDescriptor>
        let keys: (string | symbol)[]
        try {
          if (!Array.isArray(current.value)) return false
          prototype = Object.getPrototypeOf(current.value)
          descriptors = Object.getOwnPropertyDescriptors(current.value) as Record<string, PropertyDescriptor>
          keys = Reflect.ownKeys(descriptors)
        } catch {
          return false
        }
        const length = descriptors.length?.value
        if (prototype !== Array.prototype || !isNonNegativeSafeInteger(length) || length > current.schema.maxItems) return false
        if (keys.length !== length + 1) return false
        for (let index = 0; index < length; index += 1) {
          const descriptor = descriptors[String(index)]
          if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) return false
          work.push({ schema: current.schema.item, value: descriptor.value })
        }
        break
      }
    }
  }
  return true
}

function stringSetsEqual(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((value) => right.includes(value))
  )
}

function jsonValuesEqual(left: unknown, right: unknown): boolean {
  const work: Array<[unknown, unknown]> = [[left, right]]

  while (work.length > 0) {
    const [leftValue, rightValue] = work.pop()!
    if (Object.is(leftValue, rightValue)) {
      continue
    }
    if (
      typeof leftValue !== 'object' ||
      leftValue === null ||
      typeof rightValue !== 'object' ||
      rightValue === null ||
      Array.isArray(leftValue) !== Array.isArray(rightValue)
    ) {
      return false
    }
    if (Array.isArray(leftValue) && Array.isArray(rightValue)) {
      if (leftValue.length !== rightValue.length) {
        return false
      }
      for (let index = 0; index < leftValue.length; index += 1) {
        work.push([leftValue[index], rightValue[index]])
      }
      continue
    }

    const leftKeys = Object.keys(leftValue)
    const rightKeys = Object.keys(rightValue)
    if (
      leftKeys.length !== rightKeys.length ||
      !leftKeys.every((key) => Object.hasOwn(rightValue, key))
    ) {
      return false
    }
    const leftDescriptors = Object.getOwnPropertyDescriptors(leftValue)
    const rightDescriptors = Object.getOwnPropertyDescriptors(rightValue)
    for (const key of leftKeys) {
      work.push([
        leftDescriptors[key]!.value,
        rightDescriptors[key]!.value,
      ])
    }
  }

  return true
}

function cloneJsonCompatibleValue<T>(value: T): T {
  if (typeof value !== 'object' || value === null) {
    return value
  }

  const createContainer = (source: object): object =>
    Array.isArray(source)
      ? new Array(source.length)
      : Object.create(null)

  const root = createContainer(value)
  const clones = new WeakMap<object, object>([[value, root]])
  const work: Array<{ source: object; target: object }> = [
    { source: value, target: root },
  ]

  while (work.length > 0) {
    const { source, target } = work.pop()!
    const descriptors = Object.getOwnPropertyDescriptors(source)
    const keys = Array.isArray(source)
      ? Object.keys(source)
      : Object.keys(descriptors)

    for (const key of keys) {
      const sourceValue = descriptors[key]!.value
      let clonedValue = sourceValue
      if (typeof sourceValue === 'object' && sourceValue !== null) {
        const existing = clones.get(sourceValue)
        if (existing === undefined) {
          clonedValue = createContainer(sourceValue)
          clones.set(sourceValue, clonedValue)
          work.push({ source: sourceValue, target: clonedValue })
        } else {
          clonedValue = existing
        }
      }
      Object.defineProperty(target, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: clonedValue,
      })
    }
  }

  return root as T
}

/** Compares validated component contracts using set and JSON semantics. */
export function componentDescriptorsAgree(
  left: ComponentDescriptor,
  right: ComponentDescriptor,
): boolean {
  if (
    left.type !== right.type ||
    left.version !== right.version ||
    left.nodeKind !== right.nodeKind ||
    !stringSetsEqual(left.allowedParents, right.allowedParents) ||
    !stringSetsEqual(left.allowedEffects, right.allowedEffects) ||
    left.performanceTier !== right.performanceTier
  ) {
    return false
  }

  const leftSlotNames = Object.keys(left.slots)
  const rightSlotNames = Object.keys(right.slots)
  if (
    leftSlotNames.length !== rightSlotNames.length ||
    !leftSlotNames.every((name) => Object.hasOwn(right.slots, name))
  ) {
    return false
  }
  for (const slotName of leftSlotNames) {
    const leftSlot = left.slots[slotName]!
    const rightSlot = right.slots[slotName]!
    if (
      leftSlot.min !== rightSlot.min ||
      leftSlot.max !== rightSlot.max ||
      !stringSetsEqual(leftSlot.accepts, rightSlot.accepts)
    ) {
      return false
    }
  }

  return (
    jsonValuesEqual(left.defaultProps, right.defaultProps) &&
    jsonValuesEqual(left.propertySchemas, right.propertySchemas) &&
    jsonValuesEqual(left.accessibility, right.accessibility)
  )
}

/** Validates and defensively clones a component descriptor. */
export function cloneComponentDescriptor(
  descriptor: ComponentDescriptor,
): ComponentDescriptor {
  return validatedComponentDescriptor(descriptor)
}

function cloneDescriptor(
  descriptor: ComponentDescriptor,
): ComponentDescriptor {
  const slots: Record<string, ComponentSlotDescriptor> = Object.create(null)
  for (const [name, source] of Object.entries(descriptor.slots)) {
    const slot = explicitRecord(source, {
      accepts: [...source.accepts],
      min: source.min,
    }) as ComponentSlotDescriptor
    if (source.max !== undefined) defineOwnDataProperty(slot, 'max', source.max)
    defineOwnDataProperty(slots, name, slot)
  }
  const propertySchemas: Record<string, ComponentPropertySchema> = Object.create(null)
  const clonePropertySchema = (source: ComponentPropertySchema): ComponentPropertySchema => {
    switch (source.kind) {
      case 'text': return explicitRecord(source, { kind: 'text' as const, required: source.required, maxLength: source.maxLength })
      case 'number': return explicitRecord(source, { kind: 'number' as const, min: source.min, max: source.max })
      case 'boolean': return explicitRecord(source, { kind: 'boolean' as const })
      case 'enum': return explicitRecord(source, { kind: 'enum' as const, values: [...source.values] })
      case 'asset': return explicitRecord(source, { kind: 'asset' as const, kinds: [...source.kinds] })
      case 'object': {
        const fields: Record<string, ComponentPropertySchema> = Object.create(null)
        for (const [field, schema] of Object.entries(source.fields)) {
          defineOwnDataProperty(fields, field, clonePropertySchema(schema))
        }
        return explicitRecord(source, { kind: 'object' as const, fields })
      }
      case 'list': return explicitRecord(source, {
        kind: 'list' as const,
        maxItems: source.maxItems,
        item: clonePropertySchema(source.item),
      })
    }
  }
  for (const [property, source] of Object.entries(descriptor.propertySchemas)) {
    defineOwnDataProperty(propertySchemas, property, clonePropertySchema(source))
  }
  return {
    type: descriptor.type,
    version: descriptor.version,
    nodeKind: descriptor.nodeKind,
    allowedParents: [...descriptor.allowedParents],
    slots,
    defaultProps: cloneJsonCompatibleValue(descriptor.defaultProps),
    propertySchemas,
    allowedEffects: [...descriptor.allowedEffects],
    accessibility: explicitRecord(descriptor.accessibility, {
      label: descriptor.accessibility.label,
      requiresAltText: descriptor.accessibility.requiresAltText,
      keyboardOperable: descriptor.accessibility.keyboardOperable,
    }),
    performanceTier: descriptor.performanceTier,
  }
}

function validatedEffectDescriptor(value: unknown): ComponentEffectDescriptor {
  const descriptor = exactDataRecord(value, 'component effect descriptor', EFFECT_FIELDS)
  if (!isNonEmptyString(descriptor.id)) throw new Error('Invalid component effect descriptor ID')
  const conflicts = stringList(descriptor.conflicts, `conflicts for effect ${descriptor.id}`)
  if (conflicts.includes(descriptor.id)) throw new Error('Invalid component effect descriptor conflict')
  return explicitRecord(descriptor, { id: descriptor.id, conflicts })
}

function cloneEffectDescriptor(descriptor: ComponentEffectDescriptor): ComponentEffectDescriptor {
  return explicitRecord(descriptor, { id: descriptor.id, conflicts: [...descriptor.conflicts] })
}

/** Registry for exact component contracts and type-level placement checks. */
export class ComponentRegistry {
  readonly #descriptors = new Map<
    string,
    Map<number, ComponentDescriptor>
  >()

  readonly #registrationOrder: ComponentDescriptor[] = []

  readonly #effects = new Map<string, ComponentEffectDescriptor>()

  readonly #assetsById = new Map<string, AssetDescriptor>()

  readonly #assetsByPath = new Map<string, AssetDescriptor>()

  registerAsset(input: AssetDescriptor): void {
    const source = exactDataRecord(input, 'asset descriptor', new Set(['id', 'path', 'kind']))
    const kind = typeof source.kind === 'string' ? canonicalAssetKind(source.kind) : undefined
    if (!isNonEmptyString(source.id) || !isNonEmptyString(source.path) || kind === undefined) {
      throw new Error('Invalid asset descriptor')
    }
    if (
      this.#assetsById.has(source.id) || this.#assetsByPath.has(source.path) ||
      this.#assetsByPath.has(source.id) || this.#assetsById.has(source.path)
    ) {
      throw new Error('Duplicate asset descriptor ID or path')
    }
    const stored = explicitRecord(source, { id: source.id, path: source.path, kind })
    this.#assetsById.set(stored.id, stored)
    this.#assetsByPath.set(stored.path, stored)
  }

  resolveAsset(value: string): AssetDescriptor | undefined {
    const descriptor = this.#assetsById.get(value) ?? this.#assetsByPath.get(value)
    return descriptor === undefined
      ? undefined
      : explicitRecord(descriptor, { id: descriptor.id, path: descriptor.path, kind: descriptor.kind })
  }

  listAssets(): AssetDescriptor[] {
    return [...this.#assetsById.values()].map((asset) => explicitRecord(asset, {
      id: asset.id, path: asset.path, kind: asset.kind,
    }))
  }

  registerEffect(descriptor: ComponentEffectDescriptor): void {
    const stored = validatedEffectDescriptor(descriptor)
    if (this.#effects.has(stored.id)) throw new Error(`Duplicate component effect descriptor: ${stored.id}`)
    this.#effects.set(stored.id, stored)
  }

  getEffect(id: string): ComponentEffectDescriptor | undefined {
    const descriptor = this.#effects.get(id)
    return descriptor === undefined ? undefined : cloneEffectDescriptor(descriptor)
  }

  listEffects(): ComponentEffectDescriptor[] {
    return [...this.#effects.values()].map(cloneEffectDescriptor)
  }

  register(descriptor: ComponentDescriptor): void {
    const stored = cloneComponentDescriptor(descriptor)
    const versions = this.#descriptors.get(stored.type)
    if (versions?.has(stored.version)) {
      throw new Error(
        `Duplicate component descriptor: ${stored.type}@${stored.version}`,
      )
    }

    if (versions === undefined) {
      this.#descriptors.set(
        stored.type,
        new Map([[stored.version, stored]]),
      )
    } else {
      versions.set(stored.version, stored)
    }
    this.#registrationOrder.push(stored)
  }

  /** Returns only the requested version; incompatible versions never fall back. */
  get(type: string, version: number): ComponentDescriptor | undefined {
    if (!isNonEmptyString(type) || !isPositiveSafeInteger(version)) {
      return undefined
    }
    const descriptor = this.#descriptors.get(type)?.get(version)
    return descriptor === undefined ? undefined : cloneDescriptor(descriptor)
  }

  /** Returns an insertion-ordered copy that cannot mutate registry storage. */
  list(): ComponentDescriptor[] {
    return this.#registrationOrder.map(cloneDescriptor)
  }

  /** Returns a validated registry with independent descriptor storage. */
  clone(): ComponentRegistry {
    const registry = new ComponentRegistry()
    for (const asset of this.#assetsById.values()) registry.registerAsset(asset)
    for (const effect of this.#effects.values()) registry.registerEffect(effect)
    for (const descriptor of this.#registrationOrder) {
      registry.register(descriptor)
    }
    registry.validateConfiguration()
    return registry
  }

  /**
   * Checks both sides of the type-level placement contract.
   *
   * Version selection remains the document validator's responsibility because
   * the editor-facing placement API intentionally accepts component type names.
   */
  canPlace(childType: string, parentType: string, slot: string): boolean {
    const children = [...(this.#descriptors.get(childType)?.values() ?? [])]
    const parents = [...(this.#descriptors.get(parentType)?.values() ?? [])]

    return children.some(
      (child) =>
        child.allowedParents.includes(parentType) &&
        parents.some(
          (parent) =>
            Object.hasOwn(parent.slots, slot) &&
            parent.slots[slot]!.accepts.includes(childType),
        ),
    )
  }

  /**
   * Finalizes forward references after a registration batch.
   * Invalid registry configuration is a programmer error and therefore throws.
   */
  validateConfiguration(): void {
    const knownTypes = new Set(
      this.#registrationOrder.map((descriptor) => descriptor.type),
    )
    for (const effect of this.#effects.values()) {
      for (const conflict of effect.conflicts) {
        if (!this.#effects.has(conflict)) throw new Error(`Effect ${effect.id} references unknown conflict ${conflict}`)
      }
    }

    for (const descriptor of this.#registrationOrder) {
      for (const parentType of descriptor.allowedParents) {
        if (!knownTypes.has(parentType)) {
          throw new Error(
            `Component ${descriptor.type}@${descriptor.version} references unknown parent type ${parentType}`,
          )
        }
      }
      for (const effectId of descriptor.allowedEffects) {
        if (!this.#effects.has(effectId)) {
          throw new Error(`Component ${descriptor.type}@${descriptor.version} allows unknown effect ${effectId}`)
        }
      }

      for (const [slotName, slot] of Object.entries(descriptor.slots)) {
        if (!isNonNegativeSafeInteger(slot.min)) {
          throw new Error(
            `Component ${descriptor.type}@${descriptor.version} slot ${slotName} has an invalid minimum`,
          )
        }
        if (
          slot.max !== undefined &&
          (!isNonNegativeSafeInteger(slot.max) || slot.max < slot.min)
        ) {
          throw new Error(
            `Component ${descriptor.type}@${descriptor.version} slot ${slotName} has an invalid maximum`,
          )
        }
        for (const acceptedType of slot.accepts) {
          if (!knownTypes.has(acceptedType)) {
            throw new Error(
              `Component ${descriptor.type}@${descriptor.version} slot ${slotName} accepts unknown type ${acceptedType}`,
            )
          }
        }
      }
    }
  }
}

/** Creates the versioned layout/content registry used by the builder fixture. */
export function createFixtureRegistry(): ComponentRegistry {
  const registry = new ComponentRegistry()
  registry.registerEffect({ id: 'test-fade', conflicts: [] })
  registry.registerEffect({ id: 'test-particles', conflicts: ['test-shader'] })
  registry.registerEffect({ id: 'test-shader', conflicts: ['test-particles'] })
  type FixtureDescriptor = Omit<
    ComponentDescriptor,
    'version' | 'propertySchemas' | 'allowedEffects' | 'accessibility' | 'performanceTier'
  > & Partial<Pick<ComponentDescriptor, 'propertySchemas' | 'allowedEffects' | 'accessibility' | 'performanceTier'>>
  const register = (descriptor: FixtureDescriptor) =>
    registry.register({
      propertySchemas: {},
      allowedEffects: [],
      accessibility: {
        label: descriptor.type,
        requiresAltText: false,
        keyboardOperable: false,
      },
      performanceTier: 1,
      ...descriptor,
      version: 1,
    })

  register({
    type: 'layout.page-root',
    nodeKind: 'page-root',
    allowedParents: [],
    slots: {
      default: { accepts: ['layout.section'], min: 1, max: 1 },
    },
    defaultProps: {},
  })
  register({
    type: 'layout.section',
    nodeKind: 'section',
    allowedParents: ['layout.page-root'],
    slots: {
      default: {
        accepts: [
          'layout.container',
          'layout.grid',
          'layout.stack',
          'layout.slot',
        ],
        min: 1,
      },
    },
    defaultProps: {},
  })
  register({
    type: 'layout.container',
    nodeKind: 'container',
    allowedParents: ['layout.section', 'layout.grid', 'layout.stack'],
    slots: {
      default: {
        accepts: [
          'layout.grid',
          'layout.stack',
          'layout.slot',
          'content.hero',
        ],
        min: 0,
      },
      secondary: {
        accepts: ['content.hero'],
        min: 0,
      },
    },
    defaultProps: {},
  })
  register({
    type: 'layout.grid',
    nodeKind: 'grid',
    allowedParents: ['layout.section', 'layout.container', 'layout.stack'],
    slots: {
      default: {
        accepts: ['layout.container', 'layout.stack', 'layout.slot'],
        min: 0,
      },
    },
    defaultProps: {},
  })
  register({
    type: 'layout.stack',
    nodeKind: 'stack',
    allowedParents: ['layout.section', 'layout.container', 'layout.grid'],
    slots: {
      default: {
        accepts: [
          'layout.container',
          'layout.grid',
          'layout.slot',
          'content.hero',
        ],
        min: 0,
      },
    },
    defaultProps: {},
  })
  register({
    type: 'layout.slot',
    nodeKind: 'slot',
    allowedParents: [
      'layout.section',
      'layout.container',
      'layout.grid',
      'layout.stack',
    ],
    slots: {
      default: { accepts: ['content.hero'], min: 0 },
    },
    defaultProps: {},
  })
  register({
    type: 'content.hero',
    nodeKind: 'component',
    allowedParents: ['layout.container', 'layout.stack', 'layout.slot'],
    slots: {
      default: { accepts: [], min: 0, max: 0 },
    },
    defaultProps: {
      eyebrow: 'Personal site',
      heading: 'Build a memorable personal presence',
      tone: 'calm',
    },
    propertySchemas: {
      eyebrow: { kind: 'text', required: false, maxLength: 60 },
      heading: { kind: 'text', required: true, maxLength: 120 },
      tone: { kind: 'enum', values: ['calm'] },
    },
    allowedEffects: ['test-fade', 'test-particles', 'test-shader'],
    accessibility: {
      label: 'Hero',
      requiresAltText: false,
      keyboardOperable: false,
    },
  })

  registry.validateConfiguration()
  return registry
}
