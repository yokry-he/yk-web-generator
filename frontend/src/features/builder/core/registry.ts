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

function descriptorKey(type: string, version: number) {
  return `${type}\u0000${version}`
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
  readonly #descriptors = new Map<string, ComponentDescriptor>()

  register(descriptor: ComponentDescriptor): void {
    const key = descriptorKey(descriptor.type, descriptor.version)
    if (this.#descriptors.has(key)) {
      throw new Error(
        `Duplicate component descriptor: ${descriptor.type}@${descriptor.version}`,
      )
    }

    this.#descriptors.set(key, cloneDescriptor(descriptor))
  }

  /** Returns only the requested version; incompatible versions never fall back. */
  get(type: string, version: number): ComponentDescriptor | undefined {
    const descriptor = this.#descriptors.get(descriptorKey(type, version))
    return descriptor === undefined ? undefined : cloneDescriptor(descriptor)
  }

  /** Returns an insertion-ordered copy that cannot mutate registry storage. */
  list(): ComponentDescriptor[] {
    return [...this.#descriptors.values()].map(cloneDescriptor)
  }

  /**
   * Checks both sides of the type-level placement contract.
   *
   * Version selection remains the document validator's responsibility because
   * the editor-facing placement API intentionally accepts component type names.
   */
  canPlace(childType: string, parentType: string, slot: string): boolean {
    const children = [...this.#descriptors.values()].filter(
      (descriptor) => descriptor.type === childType,
    )
    const parents = [...this.#descriptors.values()].filter(
      (descriptor) => descriptor.type === parentType,
    )

    return children.some(
      (child) =>
        child.allowedParents.includes(parentType) &&
        parents.some((parent) =>
          parent.slots[slot]?.accepts.includes(childType),
        ),
    )
  }

  /**
   * Finalizes forward references after a registration batch.
   * Invalid registry configuration is a programmer error and therefore throws.
   */
  validateConfiguration(): void {
    const knownTypes = new Set(
      [...this.#descriptors.values()].map((descriptor) => descriptor.type),
    )

    for (const descriptor of this.#descriptors.values()) {
      for (const parentType of descriptor.allowedParents) {
        if (!knownTypes.has(parentType)) {
          throw new Error(
            `Component ${descriptor.type}@${descriptor.version} references unknown parent type ${parentType}`,
          )
        }
      }

      for (const [slotName, slot] of Object.entries(descriptor.slots)) {
        if (!Number.isInteger(slot.min) || slot.min < 0) {
          throw new Error(
            `Component ${descriptor.type}@${descriptor.version} slot ${slotName} has an invalid minimum`,
          )
        }
        if (
          slot.max !== undefined &&
          (!Number.isInteger(slot.max) || slot.max < slot.min)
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
