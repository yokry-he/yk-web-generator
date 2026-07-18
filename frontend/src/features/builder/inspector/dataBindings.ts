import type { ComponentPropertySchema } from '../core/registry'
import type { BuilderJsonValue, DataBinding } from '../core/types'

export interface DataBindingOption {
  label: string
  binding: DataBinding
}

const MAX_BINDING_OPTIONS = 256
const MAX_BINDING_DEPTH = 8
const MAX_CONTAINER_KEYS = 128
const MAX_TOTAL_KEYS = 2_048
const MAX_INSPECTED_NODES = 2_048
const MAX_PENDING_ITEMS = 512
const MAX_PATH_SEGMENT_LENGTH = 64
const SAFE_PATH_SEGMENT = /^[A-Za-z0-9_-]+$/
const DANGEROUS_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])

interface InspectionBudget {
  inspectedNodes: number
  totalKeys: number
}

interface SafeEntry {
  key: string
  value: BuilderJsonValue
}

class UnsafeBindingData extends Error {}

function codeUnitCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function consumeNode(budget: InspectionBudget): void {
  budget.inspectedNodes += 1
  if (budget.inspectedNodes > MAX_INSPECTED_NODES) throw new UnsafeBindingData()
}

function assertSafePathSegment(value: string): void {
  if (
    value.length === 0 ||
    value.length > MAX_PATH_SEGMENT_LENGTH ||
    !SAFE_PATH_SEGMENT.test(value) ||
    DANGEROUS_PATH_SEGMENTS.has(value)
  ) throw new UnsafeBindingData()
}

/** Inspects at most a bounded key list, then reads descriptors individually. */
function safeEntries(value: unknown, budget: InspectionBudget): SafeEntry[] {
  if (typeof value !== 'object' || value === null) return []
  let prototype: object | null
  let keys: (string | symbol)[]
  try {
    prototype = Object.getPrototypeOf(value)
    keys = Reflect.ownKeys(value)
  } catch {
    throw new UnsafeBindingData()
  }
  const array = Array.isArray(value)
  if (prototype !== (array ? Array.prototype : Object.prototype) && prototype !== null) {
    throw new UnsafeBindingData()
  }
  if (keys.length > MAX_CONTAINER_KEYS + (array ? 1 : 0)) throw new UnsafeBindingData()
  budget.totalKeys += keys.length
  if (budget.totalKeys > MAX_TOTAL_KEYS) throw new UnsafeBindingData()

  const entries: SafeEntry[] = []
  let arrayLength: number | undefined
  for (const key of keys) {
    if (typeof key !== 'string') throw new UnsafeBindingData()
    let descriptor: PropertyDescriptor | undefined
    try {
      descriptor = Object.getOwnPropertyDescriptor(value, key)
    } catch {
      throw new UnsafeBindingData()
    }
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) throw new UnsafeBindingData()
    if (array && key === 'length') {
      if (!Number.isSafeInteger(descriptor.value) || descriptor.value < 0) throw new UnsafeBindingData()
      arrayLength = descriptor.value as number
      continue
    }
    if (descriptor.enumerable !== true) throw new UnsafeBindingData()
    assertSafePathSegment(key)
    entries.push({ key, value: descriptor.value as BuilderJsonValue })
  }
  if (array) {
    if (arrayLength === undefined || entries.length !== arrayLength) throw new UnsafeBindingData()
    for (let index = 0; index < entries.length; index += 1) {
      if (entries[index]!.key !== String(index)) throw new UnsafeBindingData()
    }
  } else {
    entries.sort((left, right) => codeUnitCompare(left.key, right.key))
  }
  return entries
}

function inferredAssetKind(value: string): 'image' | 'video' | 'svg' | 'model' | 'hdr' | undefined {
  const path = value.split(/[?#]/, 1)[0]!.toLowerCase()
  if (path.endsWith('.svg')) return 'svg'
  if (/\.(?:png|jpe?g|gif|webp|avif)$/.test(path)) return 'image'
  if (/\.(?:mp4|webm|mov)$/.test(path)) return 'video'
  if (/\.(?:glb|gltf|obj|fbx)$/.test(path)) return 'model'
  if (/\.(?:hdr|exr)$/.test(path)) return 'hdr'
  return undefined
}

function valueMatchesSchema(
  value: BuilderJsonValue,
  schema: ComponentPropertySchema,
  budget: InspectionBudget,
): boolean {
  const pending: Array<{ value: BuilderJsonValue; schema: ComponentPropertySchema }> = [{ value, schema }]
  const seen = new WeakSet<object>()
  while (pending.length > 0) {
    consumeNode(budget)
    const current = pending.pop()!
    switch (current.schema.kind) {
      case 'text':
        if (
          typeof current.value !== 'string' ||
          current.value.length > current.schema.maxLength ||
          current.schema.required && current.value.trim().length === 0
        ) return false
        break
      case 'number':
        if (
          typeof current.value !== 'number' ||
          !Number.isFinite(current.value) ||
          current.value < current.schema.min ||
          current.value > current.schema.max
        ) return false
        break
      case 'boolean':
        if (typeof current.value !== 'boolean') return false
        break
      case 'enum':
        if (typeof current.value !== 'string' || !current.schema.values.includes(current.value)) return false
        break
      case 'asset': {
        if (typeof current.value !== 'string' || current.value.trim().length === 0) return false
        const kind = inferredAssetKind(current.value)
        if (kind !== undefined && !current.schema.kinds.includes(kind)) return false
        break
      }
      case 'list': {
        if (!Array.isArray(current.value) || seen.has(current.value)) return false
        seen.add(current.value)
        const entries = safeEntries(current.value, budget)
        if (entries.length > current.schema.maxItems) return false
        if (pending.length + entries.length > MAX_PENDING_ITEMS) throw new UnsafeBindingData()
        for (let index = entries.length - 1; index >= 0; index -= 1) {
          pending.push({ value: entries[index]!.value, schema: current.schema.item })
        }
        break
      }
      case 'object': {
        if (
          typeof current.value !== 'object' ||
          current.value === null ||
          Array.isArray(current.value) ||
          seen.has(current.value)
        ) return false
        seen.add(current.value)
        const entries = safeEntries(current.value, budget)
        const fields = current.schema.fields
        if (entries.some((entry) => !Object.hasOwn(fields, entry.key))) return false
        for (const [field, fieldSchema] of Object.entries(fields)) {
          if (
            fieldSchema.kind === 'text' &&
            fieldSchema.required &&
            !entries.some((entry) => entry.key === field)
          ) return false
        }
        if (pending.length + entries.length > MAX_PENDING_ITEMS) throw new UnsafeBindingData()
        for (let index = entries.length - 1; index >= 0; index -= 1) {
          const entry = entries[index]!
          pending.push({ value: entry.value, schema: fields[entry.key]! })
        }
        break
      }
    }
  }
  return true
}

/** Builds a bounded, deterministic list and returns nothing on any unsafe input. */
export function dataBindingOptions(
  dataSources: Record<string, BuilderJsonValue>,
  schema: ComponentPropertySchema,
  sourceId?: string,
): DataBindingOption[] {
  try {
    if (sourceId !== undefined) assertSafePathSegment(sourceId)
    const budget: InspectionBudget = { inspectedNodes: 0, totalKeys: 0 }
    const sourceEntries = safeEntries(dataSources, budget)
    const sources = sourceEntries.filter((entry) => sourceId === undefined || entry.key === sourceId)
    const pending = sources.map((entry) => ({
      sourceId: entry.key,
      path: '',
      value: entry.value,
      depth: 0,
    })).reverse()
    if (pending.length > MAX_PENDING_ITEMS) throw new UnsafeBindingData()
    const output: DataBindingOption[] = []
    const seen = new WeakSet<object>()

    while (pending.length > 0) {
      consumeNode(budget)
      const current = pending.pop()!
      if (current.path !== '' && valueMatchesSchema(current.value, schema, budget)) {
        if (output.length >= MAX_BINDING_OPTIONS) throw new UnsafeBindingData()
        output.push({
          label: `${current.sourceId}.${current.path}`,
          binding: { sourceId: current.sourceId, path: current.path },
        })
      }
      if (current.depth >= MAX_BINDING_DEPTH || typeof current.value !== 'object' || current.value === null) continue
      if (seen.has(current.value)) throw new UnsafeBindingData()
      seen.add(current.value)
      const entries = safeEntries(current.value, budget)
      if (pending.length + entries.length > MAX_PENDING_ITEMS) throw new UnsafeBindingData()
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index]!
        pending.push({
          sourceId: current.sourceId,
          path: current.path === '' ? entry.key : `${current.path}.${entry.key}`,
          value: entry.value,
          depth: current.depth + 1,
        })
      }
    }
    return output
  } catch {
    return []
  }
}

export function dataBindingsEqual(left: DataBinding, right: DataBinding): boolean {
  return left.sourceId === right.sourceId && left.path === right.path
}
