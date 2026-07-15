import type { BuilderCommand } from '../core/commands'
import type { ComponentRegistry } from '../core/registry'
import type { BreakpointId, BuilderDocument } from '../core/types'
import { capabilityFor } from '../session/capabilities'
import type { BuilderDropOperation } from './types'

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

function assertRegistryPlacement(
  registry: ComponentRegistry,
  active: NodeLocation,
  parent: NodeLocation,
  slot: string,
): void {
  const activeDescriptor = registry.get(
    active.node.componentType,
    active.node.componentVersion,
  )
  const parentDescriptor = registry.get(
    parent.node.componentType,
    parent.node.componentVersion,
  )
  if (
    activeDescriptor === undefined ||
    parentDescriptor === undefined ||
    !Object.hasOwn(parentDescriptor.slots, slot) ||
    !registry.canPlace(
      active.node.componentType,
      parent.node.componentType,
      slot,
    )
  ) {
    fail('builder_drop_registry_rejected')
  }
}

export function planDrop(
  document: BuilderDocument,
  registry: ComponentRegistry,
  device: BreakpointId,
  operation: BuilderDropOperation,
): BuilderCommand {
  const capabilities = capabilityFor(device)
  if (operation.placement === 'inside') {
    if (!capabilities.nestedMove) fail('builder_capability_forbidden')
  } else if (
    operation.placement === 'before' ||
    operation.placement === 'after'
  ) {
    if (!capabilities.reorder) fail('builder_capability_forbidden')
  } else {
    fail('builder_drop_invalid')
  }

  const locations = indexDocument(document)
  const active = locations.get(operation.activeNodeId)
  const target = locations.get(operation.targetNodeId)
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

  if (operation.placement === 'inside') {
    if (
      typeof operation.targetSlot !== 'string' ||
      operation.targetSlot.length === 0 ||
      !Object.hasOwn(target.node.children, operation.targetSlot) ||
      !Array.isArray(target.node.children[operation.targetSlot])
    ) {
      fail('builder_drop_invalid')
    }
    parent = target
    slot = operation.targetSlot
    index = target.node.children[slot]!.length
    if (active.parentId === parent.node.id && active.slot === slot) {
      index -= 1
    }
  } else {
    if (
      target.parentId === null ||
      target.slot === null ||
      target.index === null ||
      (operation.targetSlot !== null && operation.targetSlot !== target.slot)
    ) {
      fail('builder_drop_invalid')
    }
    const targetParent = locations.get(target.parentId)
    if (targetParent === undefined) fail('builder_drop_invalid')
    parent = targetParent
    slot = target.slot
    index = target.index + (operation.placement === 'after' ? 1 : 0)
    if (
      active.parentId === parent.node.id &&
      active.slot === slot &&
      active.index !== null &&
      active.index < index
    ) {
      index -= 1
    }
  }

  assertRegistryPlacement(registry, active, parent, slot)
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
