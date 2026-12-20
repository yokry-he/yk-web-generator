import type { TransformFrame } from './transform'

type Box = TransformFrame['box']
type Axis = 'x' | 'y'
// 缩放后的矩形分别换算为逻辑像素，数学上共线的端点可能存在微小差值。
const epsilon = 1e-8

// 所有目标点都在纸张坐标系，只有返回的 value 是父级内偏移或尺寸。
export function snapAxis(
  frame: TransformFrame,
  axis: Axis,
  moving: boolean,
  delta: number,
  crossDelta: number,
  tolerance: number,
) {
  const { box, parent, widthBase, siblings } = frame
  const horizontal = axis === 'x'
  const pos = horizontal ? 'left' : 'top'
  const size = horizontal ? 'width' : 'height'
  const cross = horizontal ? 'top' : 'left'
  const extent = horizontal ? 'height' : 'width'
  const min = horizontal && !moving ? widthBase / 100 : 0
  const max = horizontal
    ? moving
      ? widthBase
      : Math.max(min, Math.min(widthBase, frame.maxWidth ?? widthBase))
    : moving
      ? 3200
      : 1600
  const origin = moving ? parent[pos] : box[pos]
  const initial = moving ? box[pos] - origin : box[size]
  const raw = initial + delta
  let value = Math.max(min, Math.min(max, raw))
  let guide: number | undefined
  let peer: Box | undefined
  let distance = tolerance
  let crossDistance = Infinity
  const crossCenter = box[cross] + box[extent] / 2 + (moving ? crossDelta : crossDelta / 2)

  function consider(line: number, inset: number, sibling?: Box) {
    const target = line - origin - inset
    const gap = Math.abs(raw - target)
    if (!Number.isFinite(target) || gap > distance + epsilon || target < min - epsilon || target > max + epsilon)
      return
    if (horizontal && moving && inset > 0 && sibling && target + box.width > parent.width + epsilon) return
    const across = sibling ? Math.abs(crossCenter - sibling[cross] - sibling[extent] / 2) : 0
    // 等距先保留父级；同级共线时优先连接离拖动框更近的一项，最后按 DOM 顺序。
    if (guide !== undefined && Math.abs(gap - distance) <= epsilon && across >= crossDistance) return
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
  }
  return { initial, value, guide, peer }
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
