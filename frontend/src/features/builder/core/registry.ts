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

const BUILDER_NODE_KINDS = new Set<unknown>([
  'page-root',
  'section',
  'container',
  'grid',
  'stack',
  'slot',
  'component',
] satisfies BuilderNodeKind[])

function assertDescriptorShape(descriptor: ComponentDescriptor): void {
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
    defaultProps: structuredClone(descriptor.defaultProps),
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
    assertDescriptorShape(descriptor)
    const versions = this.#descriptors.get(descriptor.type)
    if (versions?.has(descriptor.version)) {
      throw new Error(
        `Duplicate component descriptor: ${descriptor.type}@${descriptor.version}`,
      )
    }

    const stored = cloneDescriptor(descriptor)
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
