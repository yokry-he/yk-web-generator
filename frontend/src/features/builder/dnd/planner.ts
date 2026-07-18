import type { BuilderCommand } from '../core/commands'
import type {
  ComponentDescriptor,
  ComponentRegistry,
} from '../core/registry'
import type { BreakpointId, BuilderDocument } from '../core/types'
import { capabilityFor } from '../session/capabilities'
import type { BuilderDropOperation } from './types'
import { sameNodeList } from './listLocation'

interface NodeLocation {
  node: BuilderDocument['pages'][number]['root']
  pageId: string
  parentId: string | null
  slot: string | null
  index: number | null
  order: number
  subtreeEnd: number
}

type WalkItem =
  | {
      phase: 'enter'
      node: NodeLocation['node']
      pageId: string
      parentId: string | null
      slot: string | null
      index: number | null
    }
  | { phase: 'leave'; location: NodeLocation }

function fail(code: string): never {
  throw new Error(code)
}

type DropPlacement = BuilderDropOperation['placement']

interface InspectedOperation {
  source: object
  placement: DropPlacement
}

const OPERATION_KEYS = new Set([
  'activeNodeId',
  'targetNodeId',
  'targetSlot',
  'placement',
])

function invalidOperation(): never {
  fail('builder_drop_invalid')
}

function safelyGetPrototype(value: object): object | null {
  try {
    return Reflect.getPrototypeOf(value)
  } catch {
    return invalidOperation()
  }
}

function safelyGetOwnKeys(value: object): (string | symbol)[] {
  try {
    return Reflect.ownKeys(value)
  } catch {
    return invalidOperation()
  }
}

function safelyGetDataProperty(value: object, key: string): unknown {
  let descriptor: PropertyDescriptor | undefined
  try {
    descriptor = Reflect.getOwnPropertyDescriptor(value, key)
  } catch {
    return invalidOperation()
  }

  if (
    descriptor === undefined ||
    !Object.hasOwn(descriptor, 'value') ||
    descriptor.enumerable !== true
  ) {
    return invalidOperation()
  }
  return descriptor.value
}

/**
 * Reads only the placement descriptor before applying device policy. Objects
 * with Object.prototype or a null prototype are accepted; arrays, class
 * instances, accessors and hostile reflection traps fail closed.
 */
function inspectOperationPlacement(value: unknown): InspectedOperation {
  if (value === null || typeof value !== 'object') return invalidOperation()

  let isArray: boolean
  try {
    isArray = Array.isArray(value)
  } catch {
    return invalidOperation()
  }
  if (isArray) return invalidOperation()

  const prototype = safelyGetPrototype(value)
  if (prototype !== Object.prototype && prototype !== null) {
    return invalidOperation()
  }

  const placement = safelyGetDataProperty(value, 'placement')
  if (
    placement !== 'before' &&
    placement !== 'inside' &&
    placement !== 'after'
  ) {
    return invalidOperation()
  }
  return { source: value, placement }
}

function parseOperation(
  inspected: InspectedOperation,
): BuilderDropOperation {
  const keys = safelyGetOwnKeys(inspected.source)
  if (
    keys.length !== OPERATION_KEYS.size ||
    keys.some(
      (key) => typeof key !== 'string' || !OPERATION_KEYS.has(key),
    )
  ) {
    return invalidOperation()
  }

  const activeNodeId = safelyGetDataProperty(
    inspected.source,
    'activeNodeId',
  )
  const targetNodeId = safelyGetDataProperty(
    inspected.source,
    'targetNodeId',
  )
  const targetSlot = safelyGetDataProperty(inspected.source, 'targetSlot')
  if (
    typeof activeNodeId !== 'string' ||
    activeNodeId.trim().length === 0 ||
    typeof targetNodeId !== 'string' ||
    targetNodeId.trim().length === 0 ||
    (targetSlot !== null &&
      (typeof targetSlot !== 'string' || targetSlot.trim().length === 0))
  ) {
    return invalidOperation()
  }

  return {
    activeNodeId,
    targetNodeId,
    targetSlot,
    placement: inspected.placement,
  }
}

/**
 * Builds one unambiguous, document-wide node index without depending on the
 * JavaScript call stack. The preorder interval on each location represents its
 * full descendant set and makes cycle checks constant-time after the walk.
 */
function indexDocument(document: BuilderDocument): Map<string, NodeLocation> {
  if (!Array.isArray(document.pages)) fail('builder_drop_invalid')

  const locations = new Map<string, NodeLocation>()
  const pending: WalkItem[] = []
  let order = 0

  for (let pageIndex = document.pages.length - 1; pageIndex >= 0; pageIndex -= 1) {
    const page = document.pages[pageIndex]
    if (
      page === undefined ||
      typeof page.id !== 'string' ||
      page.id.length === 0 ||
      page.root === null ||
      typeof page.root !== 'object'
    ) {
      fail('builder_drop_invalid')
    }
    pending.push({
      phase: 'enter',
      node: page.root,
      pageId: page.id,
      parentId: null,
      slot: null,
      index: null,
    })
  }

  while (pending.length > 0) {
    const item = pending.pop()!
    if (item.phase === 'leave') {
      item.location.subtreeEnd = order
      continue
    }

    const { node } = item
    if (
      node === null ||
      typeof node !== 'object' ||
      typeof node.id !== 'string' ||
      node.id.length === 0 ||
      locations.has(node.id) ||
      node.children === null ||
      typeof node.children !== 'object' ||
      Array.isArray(node.children)
    ) {
      fail('builder_drop_invalid')
    }

    const location: NodeLocation = {
      node,
      pageId: item.pageId,
      parentId: item.parentId,
      slot: item.slot,
      index: item.index,
      order,
      subtreeEnd: order + 1,
    }
    order += 1
    locations.set(node.id, location)
    pending.push({ phase: 'leave', location })

    const slots = Object.entries(node.children)
    for (let slotIndex = slots.length - 1; slotIndex >= 0; slotIndex -= 1) {
      const [slot, children] = slots[slotIndex]!
      if (slot.length === 0 || !Array.isArray(children)) {
        fail('builder_drop_invalid')
      }
      for (let childIndex = children.length - 1; childIndex >= 0; childIndex -= 1) {
        const child = children[childIndex]
        if (child === undefined) fail('builder_drop_invalid')
        pending.push({
          phase: 'enter',
          node: child,
          pageId: item.pageId,
          parentId: node.id,
          slot,
          index: childIndex,
        })
      }
    }
  }

  return locations
}

function exactDescriptor(
  registry: ComponentRegistry,
  location: NodeLocation,
): ComponentDescriptor {
  const descriptor = registry.get(
    location.node.componentType,
    location.node.componentVersion,
  )
  if (descriptor === undefined) fail('builder_drop_registry_rejected')
  return descriptor
}

function assertRegistryConstraints(
  registry: ComponentRegistry,
  locations: Map<string, NodeLocation>,
  active: NodeLocation,
  parent: NodeLocation,
  slot: string,
  sameList: boolean,
): void {
  const activeDescriptor = exactDescriptor(registry, active)
  const parentDescriptor = exactDescriptor(registry, parent)
  const targetSlotDescriptor = parentDescriptor.slots[slot]
  if (
    targetSlotDescriptor === undefined ||
    !activeDescriptor.allowedParents.includes(parentDescriptor.type) ||
    !targetSlotDescriptor.accepts.includes(activeDescriptor.type)
  ) {
    fail('builder_drop_registry_rejected')
  }

  if (sameList) return

  if (active.parentId === null || active.slot === null) {
    fail('builder_drop_invalid')
  }
  const sourceParent = locations.get(active.parentId)
  if (sourceParent === undefined) fail('builder_drop_invalid')
  const sourceParentDescriptor = exactDescriptor(registry, sourceParent)
  const sourceSlotDescriptor = sourceParentDescriptor.slots[active.slot]
  const sourceChildren = sourceParent.node.children[active.slot]
  const targetChildren = parent.node.children[slot]
  if (
    sourceSlotDescriptor === undefined ||
    !Array.isArray(sourceChildren) ||
    !Array.isArray(targetChildren) ||
    sourceChildren.length - 1 < sourceSlotDescriptor.min ||
    (targetSlotDescriptor.max !== undefined &&
      targetChildren.length + 1 > targetSlotDescriptor.max)
  ) {
    fail('builder_drop_registry_rejected')
  }
}

function assertMoveCapability(
  capabilities: ReturnType<typeof capabilityFor>,
  placement: DropPlacement,
  sameList: boolean,
): void {
  if (
    placement !== 'inside' &&
    !sameList &&
    !capabilities.nestedMove
  ) {
    fail('builder_capability_forbidden')
  }
}

export function planDrop(
  document: BuilderDocument,
  registry: ComponentRegistry,
  device: BreakpointId,
  operation: BuilderDropOperation,
): BuilderCommand {
  const inspectedOperation = inspectOperationPlacement(operation)
  const capabilities = capabilityFor(device)
  if (inspectedOperation.placement === 'inside') {
    if (!capabilities.nestedMove) fail('builder_capability_forbidden')
  } else {
    if (!capabilities.reorder) fail('builder_capability_forbidden')
  }
  const parsedOperation = parseOperation(inspectedOperation)

  const locations = indexDocument(document)
  const active = locations.get(parsedOperation.activeNodeId)
  const target = locations.get(parsedOperation.targetNodeId)
  if (active === undefined || target === undefined || active.parentId === null) {
    fail('builder_drop_invalid')
  }
  if (active.pageId !== target.pageId) fail('builder_drop_cross_page')
  if (
    target.order >= active.order &&
    target.order < active.subtreeEnd
  ) {
    fail('builder_drop_cycle')
  }

  let parent: NodeLocation
  let slot: string
  let index: number

  if (parsedOperation.placement === 'inside') {
    if (
      typeof parsedOperation.targetSlot !== 'string' ||
      !Object.hasOwn(target.node.children, parsedOperation.targetSlot) ||
      !Array.isArray(target.node.children[parsedOperation.targetSlot])
    ) {
      fail('builder_drop_invalid')
    }
    parent = target
    slot = parsedOperation.targetSlot
    index = target.node.children[slot]!.length
    if (active.parentId === parent.node.id && active.slot === slot) {
      index -= 1
    }
  } else {
    if (
      target.parentId === null ||
      target.slot === null ||
      target.index === null ||
      (parsedOperation.targetSlot !== null &&
        parsedOperation.targetSlot !== target.slot)
    ) {
      fail('builder_drop_invalid')
    }
    const targetParent = locations.get(target.parentId)
    if (targetParent === undefined) fail('builder_drop_invalid')
    parent = targetParent
    slot = target.slot
    index =
      target.index + (parsedOperation.placement === 'after' ? 1 : 0)
    if (
      active.parentId === parent.node.id &&
      active.slot === slot &&
      active.index !== null &&
      active.index < index
    ) {
      index -= 1
    }
  }

  const sameList = sameNodeList(active.parentId, active.slot, parent.node.id, slot)
  assertMoveCapability(
    capabilities,
    parsedOperation.placement,
    sameList,
  )
  assertRegistryConstraints(
    registry,
    locations,
    active,
    parent,
    slot,
    sameList,
  )
  if (
    active.parentId === parent.node.id &&
    active.slot === slot &&
    active.index === index
  ) {
    fail('builder_drop_noop')
  }

  return {
    type: 'MoveNode',
    nodeId: active.node.id,
    parentId: parent.node.id,
    slot,
    index,
  }
}
