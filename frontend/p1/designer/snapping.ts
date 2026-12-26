import type { TransformFrame } from './transform'
import { neighborSpacing } from './smartGap'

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
  targetBox: Box,
  tolerance: number,
  resize?: SnapRange,
  spacing = true,
) {
  const { box, parent, siblings } = frame
  const moving = !resize
  const horizontal = axis === 'x'
  const pos = horizontal ? 'left' : 'top'
  const size = horizontal ? 'width' : 'height'
  const cross = horizontal ? 'top' : 'left'
  const extent = horizontal ? 'height' : 'width'
  const raw = moving ? targetBox[pos] - parent[pos] : targetBox[size]
  const { min, max, origin, factor } = resize ?? {
    min: 0, max: positionLimit(frame, axis),
    origin: parent[pos], factor: 1,
  }
  let value = Math.max(min, Math.min(max, raw))
  let guide: number | undefined
  let peer: Box | undefined
  let distance = tolerance
  let crossDistance = Infinity
  let centerDistance = Infinity
  const crossCenter = targetBox[cross] + targetBox[extent] / 2

  function consider(line: number, inset: number, sibling?: Box, custom = false) {
    const target = (line - origin - inset) / factor
    const gap = Math.abs((raw - target) * factor)
    if (!Number.isFinite(target) || gap > distance + epsilon || target < min - epsilon || target > max + epsilon)
      return
    if (horizontal && moving && inset > 0 && (sibling || custom) && target + box.width > parent.width + epsilon) return
    const center = sibling ? Math.abs(crossCenter - sibling[cross] - sibling[extent] / 2) : 0
    // 共线时先比净距，再比中心距，防止近处的大图层被更远的小图层抢走。
    const across = sibling ? Math.max(0, center - (targetBox[extent] + sibling[extent]) / 2) : 0
    if (!custom && guide !== undefined && Math.abs(gap - distance) <= epsilon &&
        (across > crossDistance || (across === crossDistance && center >= centerDistance))) return
    value = Math.max(min, Math.min(max, target))
    guide = line
    peer = sibling
    distance = gap
    crossDistance = across
    centerDistance = center
  }

  if (tolerance > 0 && Number.isFinite(tolerance)) {
    const length = moving ? box[size] : 0
    consider(parent[pos], 0)
    consider(parent[pos] + parent[size] / 2, length / 2)
    consider(parent[pos] + parent[size], length)
    const edge = origin + raw * factor
    let secondary: { line: number; inset: number; peer: Box; error: number; across: number } | undefined
    // 自由拖动跨行排版时，可把中点对到另一排的边，反之亦然。
    // 只作候补，不能截走同边、同心、手动线或等距落点。
    function fallback(line: number, inset: number, item: Box, across: number) {
      const target = line - origin - inset
      const error = Math.abs(raw - target)
      if (error > tolerance + epsilon || target < min || target > max ||
          (horizontal && target + length > parent.width + epsilon)) return
      if (!secondary || error < secondary.error - epsilon ||
          (Math.abs(error - secondary.error) <= epsilon && across < secondary.across))
        secondary = { line, inset, peer: item, error, across }
    }
    for (const item of siblings ?? []) {
      if (!(item.width > 0 && item.height > 0)) continue
      const start = item[pos]
      const end = start + item[size]
      // 同级快照可达 999 项。投影区间连容差都碰不到时，不再逐个比较五组端点。
      if (start > edge + length + distance + epsilon || end < edge - distance - epsilon) continue
      const middle = start + item[size] / 2
      consider(start, 0, item)
      consider(end, length, item)
      consider(middle, length / 2, item)
      if (moving) {
        consider(start, length, item)
        consider(end, 0, item)
        if (frame.free && guide === undefined) {
          const across = Math.abs(crossCenter - item[cross] - item[extent] / 2) -
            (targetBox[extent] + item[extent]) / 2
          if (across > epsilon) {
            fallback(start, length / 2, item, across)
            fallback(end, length / 2, item, across)
            fallback(middle, 0, item, across)
            fallback(middle, length, item, across)
          }
        }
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
    // 居中缩放同时改变两边，不能沿用单活动边的间距公式。等距与参考线同距时保留参考线。
    if (spacing && (guide === undefined || distance > epsilon) &&
        siblings && siblings.length >= 2 && Math.abs(factor) === 1 &&
        targetBox.width > 0 && targetBox.height > 0) {
      const { delta } = neighborSpacing(targetBox, siblings, axis, moving ? 0 : factor)
      const candidate = raw + delta / factor
      const error = Math.abs(delta)
      if (error <= tolerance + epsilon && (guide === undefined || error < distance - epsilon) &&
          candidate >= min - epsilon && candidate <= max + epsilon &&
          !(horizontal && moving && candidate + box.width > parent.width + epsilon)) {
        return { value: Math.max(min, Math.min(max, candidate)), guide: undefined, peer: undefined, distance: error, byGap: true }
      }
    }
    if (guide === undefined && secondary) consider(secondary.line, secondary.inset, secondary.peer)
  }
  return { value, guide, peer, distance: guide === undefined ? Infinity : distance }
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
