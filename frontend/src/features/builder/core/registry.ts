import type { BuilderNodeKind } from './types'

export interface ComponentSlotDescriptor {
  accepts: string[]
  min: number
  max?: number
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
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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
      if (DANGEROUS_OBJECT_KEYS.has(key)) {
        invalidDefaultProps(
          context,
          `${item.path} contains dangerous key ${key}`,
        )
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

export function assertComponentDescriptor(
  descriptor: ComponentDescriptor,
): void {
  if (!isRecord(descriptor)) {
    throw new Error(
      'Invalid component descriptor: expected a non-null object',
    )
  }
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
  if (!Array.isArray(descriptor.allowedParents)) {
    throw new Error(
      `Invalid allowedParents for ${descriptor.type}@${descriptor.version}: expected an array`,
    )
  }
  if (!descriptor.allowedParents.every(isNonEmptyString)) {
    throw new Error(
      `Invalid allowedParents for ${descriptor.type}@${descriptor.version}: entries must be non-empty strings`,
    )
  }
  if (!isRecord(descriptor.slots)) {
    throw new Error(
      `Invalid slots for ${descriptor.type}@${descriptor.version}: expected an object`,
    )
  }
  if (!isRecord(descriptor.defaultProps)) {
    throw new Error(
      `Invalid defaultProps for ${descriptor.type}@${descriptor.version}: expected a non-null object`,
    )
  }
  assertJsonCompatibleValue(
    descriptor.defaultProps,
    `${descriptor.type}@${descriptor.version}`,
  )

  const allowedParents = new Set<string>()
  for (const parentType of descriptor.allowedParents) {
    if (allowedParents.has(parentType)) {
      throw new Error(
        `Duplicate allowed parent ${parentType} for ${descriptor.type}@${descriptor.version}`,
      )
    }
    allowedParents.add(parentType)
  }

  for (const [slotName, slotValue] of Object.entries(descriptor.slots)) {
    if (!isNonEmptyString(slotName)) {
      throw new Error(
        `Invalid slot name for ${descriptor.type}@${descriptor.version}: expected a non-empty string`,
      )
    }
    if (!isRecord(slotValue)) {
      throw new Error(
        `Invalid slot ${slotName} for ${descriptor.type}@${descriptor.version}: expected an object`,
      )
    }
    if (!Array.isArray(slotValue.accepts)) {
      throw new Error(
        `Invalid accepted types for ${descriptor.type}@${descriptor.version} slot ${slotName}: expected an array`,
      )
    }
    if (!slotValue.accepts.every(isNonEmptyString)) {
      throw new Error(
        `Invalid accepted types for ${descriptor.type}@${descriptor.version} slot ${slotName}: entries must be non-empty strings`,
      )
    }
    const acceptedTypes = new Set<string>()
    for (const acceptedType of slotValue.accepts) {
      if (acceptedTypes.has(acceptedType)) {
        throw new Error(
          `Duplicate accepted type ${acceptedType} for ${descriptor.type}@${descriptor.version} slot ${slotName}`,
        )
      }
      acceptedTypes.add(acceptedType)
    }
    if (!isNonNegativeSafeInteger(slotValue.min)) {
      throw new Error(
        `Invalid minimum for ${descriptor.type}@${descriptor.version} slot ${slotName}: expected a non-negative safe integer`,
      )
    }
    if (
      slotValue.max !== undefined &&
      (!isNonNegativeSafeInteger(slotValue.max) || slotValue.max < slotValue.min)
    ) {
      throw new Error(
        `Invalid maximum for ${descriptor.type}@${descriptor.version} slot ${slotName}: expected a safe integer greater than or equal to min`,
      )
    }
  }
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
    if (Object.getPrototypeOf(leftValue) !== Object.getPrototypeOf(rightValue)) {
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
      : Object.create(
          Object.getPrototypeOf(source) === null ? null : Object.prototype,
        )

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
    !stringSetsEqual(left.allowedParents, right.allowedParents)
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

  return jsonValuesEqual(left.defaultProps, right.defaultProps)
}

/** Validates and defensively clones a component descriptor. */
export function cloneComponentDescriptor(
  descriptor: ComponentDescriptor,
): ComponentDescriptor {
  assertComponentDescriptor(descriptor)
  return cloneDescriptor(descriptor)
}

function cloneDescriptor(
  descriptor: ComponentDescriptor,
): ComponentDescriptor {
  return {
    ...descriptor,
    allowedParents: [...descriptor.allowedParents],
    slots: Object.fromEntries(
      Object.entries(descriptor.slots).map(([name, slot]) => [
        name,
        { ...slot, accepts: [...slot.accepts] },
      ]),
    ),
    defaultProps: cloneJsonCompatibleValue(descriptor.defaultProps),
  }
}

/** Registry for exact component contracts and type-level placement checks. */
export class ComponentRegistry {
  readonly #descriptors = new Map<
    string,
    Map<number, ComponentDescriptor>
  >()

  readonly #registrationOrder: ComponentDescriptor[] = []

  register(descriptor: ComponentDescriptor): void {
    const stored = cloneComponentDescriptor(descriptor)
    const versions = this.#descriptors.get(descriptor.type)
    if (versions?.has(descriptor.version)) {
      throw new Error(
        `Duplicate component descriptor: ${descriptor.type}@${descriptor.version}`,
      )
    }

    if (versions === undefined) {
      this.#descriptors.set(
        descriptor.type,
        new Map([[descriptor.version, stored]]),
      )
    } else {
      versions.set(descriptor.version, stored)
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

    for (const descriptor of this.#registrationOrder) {
      for (const parentType of descriptor.allowedParents) {
        if (!knownTypes.has(parentType)) {
          throw new Error(
            `Component ${descriptor.type}@${descriptor.version} references unknown parent type ${parentType}`,
          )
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
  const register = (descriptor: Omit<ComponentDescriptor, 'version'>) =>
    registry.register({ ...descriptor, version: 1 })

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
    },
  })

  registry.validateConfiguration()
  return registry
}
