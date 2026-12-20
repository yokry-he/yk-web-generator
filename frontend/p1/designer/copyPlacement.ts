import { deviceStyle, freeOffset, instancePlacement } from './canvasStyle'
import { instanceLayout } from './instances'
import type { DesignNode, Device } from './model'

export interface CopyOffset {
  // 横向与文档同单位：自由布局为像素，绝对定位为父级百分比。
  free: boolean
  dx: number
  dy: number
  limit: number
}

export function copyPoint(
  node: DesignNode, index: number, device: Device, sources: ReadonlyMap<string, DesignNode>, free: boolean,
) {
  const source = node.sourceId && sources.get(node.sourceId)
  const style = source
    ? instancePlacement(instanceLayout(node, source, device), node, source, device)
    : deviceStyle(node, device)
  if (free) return { x: style.freeX ?? 0, y: style.freeY ?? freeOffset(index) }
  if (style.position === 'absolute') return { x: style.x ?? 0, y: style.y ?? 0 }
}

export type CopyPoint = NonNullable<ReturnType<typeof copyPoint>>

// 统一裁剪整组的位移，避免靠边的副本改变组内间距。
export function constrainCopy(points: CopyPoint[], offset: CopyOffset): CopyOffset {
  let { dx, dy } = offset
  for (const point of points) {
    const x = Math.min(point.x, offset.limit)
    dx = Math.max(-x, Math.min(dx, offset.limit - x))
    dy = Math.max(-point.y, Math.min(dy, 3200 - point.y))
  }
  return { ...offset, dx, dy }
}

export function placeCopy(node: DesignNode, device: Device, point: CopyPoint, offset: CopyOffset) {
  const key = device === 'desktop' ? 'style' : device
  const x = Number((Math.min(point.x, offset.limit) + offset.dx).toFixed(6))
  const y = Number((point.y + offset.dy).toFixed(6))
  // 自由层缺省 Y 由序号推导，横向拖动也要固定原来的纵坐标。
  const placement = offset.free ? { freeX: x, freeY: y } : { x, y }
  node[key] = { ...node[key], ...placement }
}
