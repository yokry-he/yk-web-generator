import { deviceStyle, freeOffset, instancePlacement } from './canvasStyle'
import { instanceLayout } from './instances'
import type { Command, DesignNode, Device, NodeStyle } from './model'
import { transformPatch } from './transform'

export interface Cell {
  id: string
  rect: DOMRect
  index: number
  layoutSize?: { width: number; height: number }
}

export function intersecting(cells: Cell[], left: number, top: number, right: number, bottom: number) {
  return cells.filter(
    ({ rect }) => rect.right > left && rect.left < right && rect.bottom > top && rect.top < bottom,
  )
}

// 只在按下和布局变化时量一次；实例内部的投影节点不是当前设计树的子层。
export function measureChildren(parent: HTMLElement, selected?: Set<string>) {
  const cells: Cell[] = []
  let index = 0
  for (const el of parent.children) {
    if (!(el instanceof HTMLElement) || !el.dataset.nodeId || !el.classList.contains('yk-canvas-node')) continue
    const id = el.dataset.nodeId
    const order = index++
    if (el.dataset.locked || (selected && !selected.has(id))) continue
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) cells.push({ id, rect, index: order })
  }
  return cells
}

export function selectionLayers(
  nodes: readonly DesignNode[],
  cells: Cell[],
  device: Device,
  sources: ReadonlyMap<string, DesignNode>,
  free: boolean,
  width: number,
) {
  if (nodes.length < 2 || nodes.length !== cells.length || !Number.isFinite(width) || width <= 0) return
  const x = free ? 'freeX' : 'x'
  const y = free ? 'freeY' : 'y'
  const unit = free ? 1 : width / 100
  const maxX = free ? Math.max(0, Math.min(3200, width - 32)) : 100
  const layers: {
    node: DesignNode
    style: NodeStyle
    left: number
    top: number
    inheritsX: boolean
    inheritsY: boolean
  }[] = []
  let lowX = -Infinity,
    lowY = -Infinity,
    highX = Infinity,
    highY = Infinity
  const ids = new Set(nodes.map((n) => n.id))
  for (const [i, node] of nodes.entries()) {
    if (node.locked || cells[i].id !== node.id) return
    const source = node.kind === 'instance' ? sources.get(node.sourceId ?? '') : undefined
    if (node.kind === 'instance' && !source) return
    const own = deviceStyle(node, device)
    const style = source ? instancePlacement(instanceLayout(node, source, device), node, source, device) : own
    if (!free && style.position !== 'absolute') return
    const left = Math.min(maxX, style[x] ?? 0)
    const top = style[y] ?? (free ? freeOffset(cells[i].index) : 0)
    lowX = Math.max(lowX, -left * unit)
    lowY = Math.max(lowY, -top)
    highX = Math.min(highX, (maxX - left) * unit)
    highY = Math.min(highY, 3200 - top)
    const linked = !!source && ids.has(source.id)
    // 同选源时，继承的坐标随源更新。自由布局默认 Y 取决于各自序号，不能当成同一坐标。
    const inheritsX = linked && own[x] === undefined
    const inheritsY = linked && own[y] === undefined && (!free || style[y] !== undefined)
    layers.push({ node, style, left, top, inheritsX, inheritsY })
  }
  function shift(dx: number, dy: number) {
    const moveX = Math.min(highX, Math.max(lowX, dx))
    const moveY = Math.min(highY, Math.max(lowY, dy))
    return {
      dx: moveX,
      dy: moveY,
      command(): Command | undefined {
        const commands: Command[] = []
        for (const { node, style, left, top, inheritsX, inheritsY } of layers) {
          const changes: NodeStyle = {}
          if (moveX && !inheritsX) changes[x] = Number((left + moveX / unit).toFixed(9))
          if (moveY && !inheritsY) changes[y] = Number((top + moveY).toFixed(9))
          const patch = transformPatch(node, device, changes, style)
          if (patch) commands.push({ type: 'patch', id: node.id, patch })
        }
        if (commands.length) return { type: 'batch', commands }
      },
    }
  }
  return { layers, x, y, unit, maxX, shift } as const
}

export function translation(...args: Parameters<typeof selectionLayers>) {
  return selectionLayers(...args)?.shift
}
