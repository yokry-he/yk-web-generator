import type { PublicBuilderCommand } from '../core/commands'
import type { BuilderDocument, BuilderNode } from '../core/types'
import { sameNodeList } from '../dnd/listLocation'
import type { TemplatePackage } from '../packages/types'
import type { capabilityFor } from './capabilities'

interface NodeLocation {
  node: BuilderNode
  pageId: string
  parentId: string | null
  slot: string | null
}

/**
 * Authorizes a direct MoveNode against the current owned child lists. The
 * traversal rejects ambiguous/corrupt trees so stale IDs cannot be promoted to
 * desktop nested-move authority before the session validates the command.
 */
export function authorizeMoveNode(
  document: BuilderDocument,
  templatePackage: TemplatePackage,
  command: Extract<PublicBuilderCommand, { type: 'MoveNode' }>,
  capability: ReturnType<typeof capabilityFor>,
): boolean {
  if (!Number.isSafeInteger(command.index) || command.index < 0) return false
  const locations = new Map<string, NodeLocation>()
  const pending: NodeLocation[] = document.pages.map((page) => ({
    node: page.root, pageId: page.id, parentId: null, slot: null,
  }))
  while (pending.length > 0) {
    const location = pending.pop()!
    if (locations.has(location.node.id)) return false
    locations.set(location.node.id, location)
    for (const [slot, children] of Object.entries(location.node.children)) {
      if (!Array.isArray(children)) return false
      for (const child of children) {
        pending.push({ node: child, pageId: location.pageId, parentId: location.node.id, slot })
      }
    }
  }

  const source = locations.get(command.nodeId)
  const target = locations.get(command.parentId)
  if (
    source === undefined || target === undefined ||
    source.parentId === null || source.slot === null ||
    source.pageId !== target.pageId
  ) return false

  const targetChildren = target.node.children[command.slot]
  const targetDescriptor = templatePackage.components.get(target.node.componentType, target.node.componentVersion)
  const sourceDescriptor = templatePackage.components.get(source.node.componentType, source.node.componentVersion)
  const targetSlot = targetDescriptor?.slots[command.slot]
  const sameList = sameNodeList(source.parentId, source.slot, command.parentId, command.slot)
  if (
    !Object.hasOwn(target.node.children, command.slot) ||
    !Array.isArray(targetChildren) ||
    targetSlot === undefined || sourceDescriptor === undefined ||
    !targetSlot.accepts.includes(source.node.componentType) ||
    !sourceDescriptor.allowedParents.includes(target.node.componentType) ||
    command.index > targetChildren.length - (sameList ? 1 : 0)
  ) return false

  // Moving a node into itself or one of its descendants would create a cycle.
  let ancestor: NodeLocation | undefined = target
  while (ancestor !== undefined) {
    if (ancestor.node.id === source.node.id) return false
    ancestor = ancestor.parentId === null ? undefined : locations.get(ancestor.parentId)
  }

  return sameList ? capability.reorder === true : capability.nestedMove === true
}
