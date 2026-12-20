import type { TransformFrame } from './transform'
import type { Axis } from './transformRulers'

type Box = TransformFrame['box']
export interface Gap {
  axis: Axis
  start: number
  end: number
  cross: number
}

// 只看在另一轴有交集的邻居；两次线性扫描找到两侧和延续间距，不枚举所有同级组合。
export function selectionSpacing(box: Box, peers: readonly Box[], axis: Axis, edge = 0) {
  const pos = axis === 'x' ? 'left' : 'top'
  const size = axis === 'x' ? 'width' : 'height'
  const cross = axis === 'x' ? 'top' : 'left'
  const extent = axis === 'x' ? 'height' : 'width'
  const end = (b: Box) => b[pos] + b[size]
  const far = (b: Box) => b[cross] + b[extent]
  const gap = (a: Box, b: Box): Gap => ({
    axis, start: end(a), end: b[pos],
    cross: (Math.max(a[cross], b[cross]) + Math.min(far(a), far(b))) / 2,
  })
  function neighbor(from: Box, before: boolean) {
    let best: Box | undefined
    for (const peer of peers) {
      if (peer === from || peer[cross] >= far(from) || far(peer) <= from[cross]) continue
      if (before ? end(peer) <= from[pos] && (!best || end(peer) > end(best))
        : peer[pos] >= end(from) && (!best || peer[pos] < best[pos])) best = peer
    }
    return best
  }
  const before = neighbor(box, true)
  const after = neighbor(box, false)
  const gaps: Gap[] = []
  if (before) gaps.push(gap(before, box))
  if (after) gaps.push(gap(box, after))
  // 移动取两边差的一半；拉伸只改变活动边所在的一个间距。
  let delta = before && after ? (after[pos] - end(box) - (box[pos] - end(before))) / (edge ? 1 : 2) : Infinity
  let reference: Gap | undefined
  function repeat(anchor: Box, other: Box | undefined, left: boolean) {
    if (!other) return
    const sample = left ? gap(other, anchor) : gap(anchor, other)
    const distance = sample.end - sample.start
    if (distance <= 0) return
    const offset = left ? end(anchor) + distance - box[pos] : anchor[pos] - distance - end(box)
    if (Math.abs(offset) < Math.abs(delta)) {
      delta = offset
      reference = sample
    }
  }
  if (before && edge <= 0) repeat(before, neighbor(before, true), true)
  if (after && edge >= 0) repeat(after, neighbor(after, false), false)
  if (reference && Math.abs(delta) < 0.001) gaps.push(reference)
  return { gaps, delta }
}
