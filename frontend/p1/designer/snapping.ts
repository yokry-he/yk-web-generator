import type { TransformFrame } from './transform'

type Box = TransformFrame['box']
type Axis = 'x' | 'y'
// 缩放后的矩形分别换算为逻辑像素，数学上共线的端点可能存在微小差值。
const epsilon = 1e-8

// 自由坐标按像素保存，窄屏需保留 32px 的可选区域；绝对定位横坐标为百分比。
export function positionLimit(frame: TransformFrame, axis: Axis) {
  if (axis === 'y') return 3200
  return frame.free ? Math.max(0, Math.min(3200, frame.parent.width - 32)) : frame.widthBase
}

export interface SnapRange {
  origin: number
  // 活动边的纸张坐标 = 固定锚点 + factor * 尺寸；居中时系数为 +/- 0.5。
  factor: number
  min: number
  max: number
}

// 移动时比较整框，缩放时只比较活动边；所有目标统一在纸张坐标系竞争。
export function snapAxis(
  frame: TransformFrame,
  axis: Axis,
  raw: number,
  crossDelta: number,
  tolerance: number,
  resize?: SnapRange,
) {
  const { box, parent, siblings } = frame
  const moving = !resize
  const horizontal = axis === 'x'
  const pos = horizontal ? 'left' : 'top'
  const size = horizontal ? 'width' : 'height'
  const cross = horizontal ? 'top' : 'left'
  const extent = horizontal ? 'height' : 'width'
  const { min, max, origin, factor } = resize ?? {
    min: 0, max: positionLimit(frame, axis),
    origin: parent[pos], factor: 1,
  }
  let value = Math.max(min, Math.min(max, raw))
  let guide: number | undefined
  let peer: Box | undefined
  let distance = tolerance
  let crossDistance = Infinity
  const crossCenter = box[cross] + box[extent] / 2 + crossDelta

  function consider(line: number, inset: number, sibling?: Box, custom = false) {
    const target = (line - origin - inset) / factor
    const gap = Math.abs((raw - target) * factor)
    if (!Number.isFinite(target) || gap > distance + epsilon || target < min - epsilon || target > max + epsilon)
      return
    if (horizontal && moving && inset > 0 && (sibling || custom) && target + box.width > parent.width + epsilon) return
    const across = sibling ? Math.abs(crossCenter - sibling[cross] - sibling[extent] / 2) : 0
    // 等距先保留父级；同级共线时优先连接离拖动框更近的一项，最后按 DOM 顺序。
    if (!custom && guide !== undefined && Math.abs(gap - distance) <= epsilon && across >= crossDistance) return
    value = Math.max(min, Math.min(max, target))
    guide = line
    peer = sibling
    distance = gap
    crossDistance = across
  }

  if (tolerance > 0 && Number.isFinite(tolerance)) {
    const length = moving ? box[size] : 0
    consider(parent[pos], 0)
    consider(parent[pos] + parent[size] / 2, length / 2)
    consider(parent[pos] + parent[size], length)
    for (const item of siblings ?? []) {
      const start = item[pos]
      const end = start + item[size]
      consider(start, 0, item)
      consider(end, length, item)
      consider(start + item[size] / 2, length / 2, item)
      if (moving) {
        consider(start, length, item)
        consider(end, 0, item)
      }
    }
    for (const line of frame.guides ?? []) {
      if (line.axis !== axis) continue
      consider(line.at, 0, undefined, true)
      if (moving) {
        consider(line.at, length / 2, undefined, true)
        consider(line.at, length, undefined, true)
      }
    }
  }
  return { value, guide, peer }
}

// 两轴都结算后再取跨度，避免对角拖动时距离和线端落在旧位置。
export function guideSpan(axis: Axis, box: Box, parent: Box, peer?: Box) {
  const other = peer ?? parent
  const pos = axis === 'x' ? 'top' : 'left'
  const size = axis === 'x' ? 'height' : 'width'
  const start = Math.min(box[pos], other[pos])
  const end = Math.max(box[pos] + box[size], other[pos] + other[size])
  const length = end - start
  const gap = peer ? Math.max(0, length - box[size] - peer[size]) : undefined
  return { start, length, gap }
}
