import type { BuilderNode } from '../core/types'

export const BUILDER_LAYER_RENDER_LIMIT = 500
export const BUILDER_LAYER_MAX_INDENT = 16

export interface VisibleLayerEntry {
  node: BuilderNode
  level: number
  parentId?: string
  hasChildren: boolean
  expanded: boolean
  positionInSet: number
  setSize: number
}

export interface VisibleLayerTree {
  entries: VisibleLayerEntry[]
  hasMore: boolean
}

export function firstLayerChild(node: BuilderNode): BuilderNode | undefined {
  for (const slotChildren of Object.values(node.children)) {
    if (slotChildren.length > 0) return slotChildren[0]
  }
  return undefined
}

interface LayerChildCursor {
  slots: BuilderNode[][]
  slotIndex: number
  childIndex: number
  position: number
  setSize: number
  remaining: number
}

function createChildCursor(node: BuilderNode): LayerChildCursor {
  const slots = Object.values(node.children)
  let setSize = 0
  for (const slot of slots) setSize += slot.length
  return {
    slots,
    slotIndex: 0,
    childIndex: 0,
    position: 0,
    setSize,
    remaining: setSize,
  }
}

function takeNextChild(
  cursor: LayerChildCursor,
): { node: BuilderNode; positionInSet: number } | undefined {
  while (cursor.slotIndex < cursor.slots.length) {
    const slot = cursor.slots[cursor.slotIndex]!
    const node = slot[cursor.childIndex]
    if (node !== undefined) {
      cursor.childIndex += 1
      cursor.position += 1
      cursor.remaining -= 1
      return { node, positionInSet: cursor.position }
    }
    cursor.slotIndex += 1
    cursor.childIndex = 0
  }
  return undefined
}

export function buildVisibleLayerEntries(
  root: BuilderNode,
  collapsed: ReadonlySet<string>,
  limit = BUILDER_LAYER_RENDER_LIMIT,
): VisibleLayerTree {
  const result: VisibleLayerEntry[] = []
  if (limit <= 0) return { entries: result, hasMore: true }

  const rootChildren = createChildCursor(root)
  const rootExpanded =
    rootChildren.setSize > 0 && !collapsed.has(root.id)
  result.push({
    node: root,
    level: 1,
    hasChildren: rootChildren.setSize > 0,
    expanded: rootExpanded,
    positionInSet: 1,
    setSize: 1,
  })

  const stack: Array<{
    parent: BuilderNode
    parentLevel: number
    cursor: LayerChildCursor
  }> = []
  if (rootExpanded) {
    stack.push({ parent: root, parentLevel: 1, cursor: rootChildren })
  }

  while (stack.length > 0 && result.length < limit) {
    const frame = stack.at(-1)!
    const next = takeNextChild(frame.cursor)
    if (next === undefined) {
      stack.pop()
      continue
    }
    const childChildren = createChildCursor(next.node)
    const expanded =
      childChildren.setSize > 0 && !collapsed.has(next.node.id)
    result.push({
      node: next.node,
      level: frame.parentLevel + 1,
      parentId: frame.parent.id,
      hasChildren: childChildren.setSize > 0,
      expanded,
      positionInSet: next.positionInSet,
      setSize: frame.cursor.setSize,
    })
    if (expanded) {
      stack.push({
        parent: next.node,
        parentLevel: frame.parentLevel + 1,
        cursor: childChildren,
      })
    }
  }
  return {
    entries: result,
    hasMore: stack.some((frame) => frame.cursor.remaining > 0),
  }
}
