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

export function layerChildrenOf(node: BuilderNode): BuilderNode[] {
  const children: BuilderNode[] = []
  for (const slotChildren of Object.values(node.children)) {
    children.push(...slotChildren)
  }
  return children
}

export function buildVisibleLayerEntries(
  root: BuilderNode,
  collapsed: ReadonlySet<string>,
  limit = BUILDER_LAYER_RENDER_LIMIT,
): VisibleLayerTree {
  const result: VisibleLayerEntry[] = []
  const stack: Array<{
    node: BuilderNode
    level: number
    parentId?: string
    positionInSet: number
    setSize: number
  }> = [
    { node: root, level: 1, positionInSet: 1, setSize: 1 },
  ]
  while (stack.length > 0 && result.length < limit) {
    const current = stack.pop()!
    const children = layerChildrenOf(current.node)
    const expanded = children.length > 0 && !collapsed.has(current.node.id)
    result.push({
      ...current,
      hasChildren: children.length > 0,
      expanded,
    })
    if (!expanded) continue
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({
        node: children[index]!,
        level: current.level + 1,
        parentId: current.node.id,
        positionInSet: index + 1,
        setSize: children.length,
      })
    }
  }
  return { entries: result, hasMore: stack.length > 0 }
}
