import { executeBuilderCommand, type PublicBuilderCommand } from '../core/commands'
import type { ComponentRegistry } from '../core/registry'
import type { BreakpointId, BuilderDocument, BuilderNode } from '../core/types'
import { planDrop } from '../dnd/planner'

export type BuilderLayerAction =
  | 'move-up'
  | 'move-down'
  | 'move-inside'
  | 'move-outside'
  | 'duplicate'
  | 'remove'

export interface BuilderLayerActionPlan {
  command: PublicBuilderCommand
  focusNodeId: string
}

interface LayerLocation {
  node: BuilderNode
  parent?: BuilderNode
  slot?: string
  index?: number
}

function locateNode(document: BuilderDocument, nodeId: string): LayerLocation | undefined {
  for (const page of document.pages) {
    const pending: LayerLocation[] = [{ node: page.root }]
    while (pending.length > 0) {
      const current = pending.pop()!
      if (current.node.id === nodeId) return current
      for (const [slot, children] of Object.entries(current.node.children)) {
        for (let index = children.length - 1; index >= 0; index -= 1) {
          pending.push({ node: children[index]!, parent: current.node, slot, index })
        }
      }
    }
  }
  return undefined
}

function existingNodeIds(document: BuilderDocument): Set<string> {
  const result = new Set<string>()
  for (const page of document.pages) {
    const pending = [page.root]
    while (pending.length > 0) {
      const node = pending.pop()!
      result.add(node.id)
      for (const children of Object.values(node.children)) pending.push(...children)
    }
  }
  return result
}

function subtreeIds(root: BuilderNode): string[] {
  const result: string[] = []
  const pending = [root]
  while (pending.length > 0) {
    const node = pending.pop()!
    result.push(node.id)
    for (const children of Object.values(node.children)) {
      for (let index = children.length - 1; index >= 0; index -= 1) pending.push(children[index]!)
    }
  }
  return result
}

function defineIdMappingEntry(
  mapping: Record<string, string>,
  sourceId: string,
  targetId: string,
): void {
  Object.defineProperty(mapping, sourceId, {
    value: targetId,
    configurable: true,
    enumerable: true,
    writable: true,
  })
}

function allocateDuplicateIds(document: BuilderDocument, root: BuilderNode): Record<string, string> {
  if (typeof globalThis.crypto?.randomUUID !== 'function') throw new Error('builder_secure_id_unavailable')
  const used = existingNodeIds(document)
  const mapping = Object.create(null) as Record<string, string>
  for (const sourceId of subtreeIds(root)) {
    let allocated = ''
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const candidate = `bnode_${globalThis.crypto.randomUUID()}`
      if (!used.has(candidate)) {
        used.add(candidate)
        allocated = candidate
        break
      }
    }
    if (allocated === '') throw new Error('builder_secure_id_collision')
    defineIdMappingEntry(mapping, sourceId, allocated)
  }
  return mapping
}

function previewDuplicateIds(document: BuilderDocument, root: BuilderNode): Record<string, string> {
  const used = existingNodeIds(document)
  const mapping = Object.create(null) as Record<string, string>
  subtreeIds(root).forEach((sourceId, index) => {
    let candidate = `builder-duplicate-preview-${index}`
    while (used.has(candidate)) candidate += '-next'
    used.add(candidate)
    defineIdMappingEntry(mapping, sourceId, candidate)
  })
  return mapping
}

function validateSimpleCommand(
  document: BuilderDocument,
  registry: ComponentRegistry,
  command: PublicBuilderCommand,
): PublicBuilderCommand | undefined {
  try {
    executeBuilderCommand(document, registry, command)
    return command
  } catch {
    return undefined
  }
}

function planMove(
  document: BuilderDocument,
  registry: ComponentRegistry,
  breakpoint: BreakpointId,
  nodeId: string,
  action: BuilderLayerAction,
): PublicBuilderCommand | undefined {
  const active = locateNode(document, nodeId)
  if (active?.parent === undefined || active.slot === undefined || active.index === undefined) return undefined
  const siblings = active.parent.children[active.slot]!
  try {
    if (action === 'move-up' && active.index > 0) {
      return planDrop(document, registry, breakpoint, {
        activeNodeId: nodeId,
        targetNodeId: siblings[active.index - 1]!.id,
        targetSlot: null,
        placement: 'before',
      }) as PublicBuilderCommand
    }
    if (action === 'move-down' && active.index + 1 < siblings.length) {
      return planDrop(document, registry, breakpoint, {
        activeNodeId: nodeId,
        targetNodeId: siblings[active.index + 1]!.id,
        targetSlot: null,
        placement: 'after',
      }) as PublicBuilderCommand
    }
    if (action === 'move-inside' && active.index > 0) {
      const target = siblings[active.index - 1]!
      const descriptor = registry.get(target.componentType, target.componentVersion)
      for (const slot of Object.keys(descriptor?.slots ?? {})) {
        try {
          return planDrop(document, registry, breakpoint, {
            activeNodeId: nodeId,
            targetNodeId: target.id,
            targetSlot: slot,
            placement: 'inside',
          }) as PublicBuilderCommand
        } catch {
          // Try the next declared slot; planDrop remains the final authority.
        }
      }
      return undefined
    }
    if (action === 'move-outside') {
      const parent = locateNode(document, active.parent.id)
      if (parent?.parent === undefined) return undefined
      return planDrop(document, registry, breakpoint, {
        activeNodeId: nodeId,
        targetNodeId: active.parent.id,
        targetSlot: null,
        placement: 'after',
      }) as PublicBuilderCommand
    }
  } catch {
    return undefined
  }
  return undefined
}

export function planBuilderLayerAction(
  document: BuilderDocument,
  registry: ComponentRegistry,
  breakpoint: BreakpointId,
  nodeId: string,
  action: BuilderLayerAction,
  allocateIds = false,
): BuilderLayerActionPlan | undefined {
  const active = locateNode(document, nodeId)
  if (active === undefined || active.node.editor.locked) return undefined

  if (action.startsWith('move-')) {
    const command = planMove(document, registry, breakpoint, nodeId, action)
    return command === undefined ? undefined : { command, focusNodeId: nodeId }
  }
  if (action === 'remove') {
    const command = validateSimpleCommand(document, registry, { type: 'RemoveNode', nodeId })
    return command === undefined ? undefined : { command, focusNodeId: nodeId }
  }
  const newIds = allocateIds
    ? allocateDuplicateIds(document, active.node)
    : previewDuplicateIds(document, active.node)
  const command = validateSimpleCommand(document, registry, { type: 'DuplicateNode', nodeId, newIds })
  return command === undefined
    ? undefined
    : { command, focusNodeId: newIds[nodeId]! }
}
