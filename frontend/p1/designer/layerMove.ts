import type { TreeDropInfo } from 'naive-ui'
import type { Command, DesignNode, DesignPage } from './model'

export type LayerPosition = TreeDropInfo['dropPosition']
export type LayerMove = Extract<Command, { type: 'move' }>

interface Layer {
  node: DesignNode
  parent?: Layer
  index: number
  number: string
  depth: number
  height: number
  locked: boolean
  movable: boolean
  hasInstance: boolean
}

// 只索引真实图层。父链用于定位和防环，子树摘要避免拖动、筛选期间重复扫描后代。
export function indexLayers(nodes: DesignNode[]) {
  const layers = new Map<string, Layer>()
  function visit(node: DesignNode, index: number, parent?: Layer) {
    const locked = !!(parent?.locked || node.locked)
    const layer: Layer = {
      node,
      parent,
      index,
      number: (parent ? parent.number + '.' : '') + (index + 1),
      depth: (parent?.depth ?? 0) + 1,
      height: 1,
      locked,
      movable: !locked,
      hasInstance: node.kind === 'instance',
    }
    layers.set(node.id, layer)
    node.children.forEach((child, i) => {
      const item = visit(child, i, layer)
      layer.height = Math.max(layer.height, item.height + 1)
      layer.movable &&= item.movable
      layer.hasInstance ||= item.hasInstance
    })
    return layer
  }
  nodes.forEach((node, index) => visit(node, index))
  return layers
}

// 移出源组件会使属性目标或实例文案失效。多层源同时有引用时留在最内层即可。
function protectedSource(source: Layer, layers: Map<string, Layer>, pages: DesignPage[]) {
  const owners = new Map<string, Layer>()
  for (let item = source.parent; item; item = item.parent) {
    if (item.node.reusable) owners.set(item.node.id, item)
  }
  if (!owners.size) return
  let scope: Layer | undefined
  function coversMovingLayer({ id }: { id: string }) {
    for (let item = layers.get(id); item; item = item.parent) {
      if (item === source) return true
    }
    return false
  }
  for (const owner of owners.values()) {
    if (owner.node.componentProps?.some(({ targetId }) => coversMovingLayer({ id: targetId }))) {
      scope = owner
      break
    }
  }
  function visit(node: DesignNode) {
    const owner = node.sourceId && owners.get(node.sourceId)
    if (owner && owner.depth > (scope?.depth ?? 0) && node.textOverrides?.some(coversMovingLayer)) {
      scope = owner
    }
    node.children.forEach(visit)
  }
  pages.forEach((page) => page.nodes.forEach(visit))
  return scope
}

export function layerMoves(layers: Map<string, Layer>, pages: DesignPage[], id: string) {
  const source = layers.get(id)
  const scope = source?.movable && protectedSource(source, layers, pages)
  return (targetId: string, position: LayerPosition): LayerMove | null => {
    const target = layers.get(targetId)
    if (!source?.movable || !target || target === source) return null
    const inside = position === 'inside'
    if (inside && target.node.kind !== 'section') return null
    const parent = inside ? target : target.parent
    if (parent?.locked || (parent?.depth ?? 0) + source.height > 10) return null
    let inScope = !scope
    for (let item = parent; item; item = item.parent) {
      if (item === source || (source.hasInstance && item.node.reusable && !item.node.allowNested)) return null
      if (item === scope) inScope = true
    }
    if (!inScope) return null

    // move 接受删除前的槽位。同父级时源节点两侧都表示原位，不能重复扣减下标。
    const index = inside ? target.node.children.length : target.index + (position === 'after' ? 1 : 0)
    if (source.parent === parent && (index === source.index || index === source.index + 1)) return null
    return { type: 'move', id, to: { parentId: parent?.node.id ?? null, index } }
  }
}

// 以实际可见行高为准，和画布缩放无关。区块中部始终表示嵌套，拒绝时不改判为排序。
export function layerPosition(section: boolean, offset: number, height: number): LayerPosition | null {
  if (!(height > 0 && offset >= 0 && offset <= height)) return null
  if (section && offset > height / 4 && offset < height * 0.75) return 'inside'
  return offset < height / 2 ? 'before' : 'after'
}
