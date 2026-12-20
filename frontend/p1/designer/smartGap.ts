import { selectionSpacing, type Gap } from './selectionSpacing'
import type { TransformFrame } from './transform'
import type { Axis } from './transformRulers'

type Box = TransformFrame['box']
export type SmartGap = Gap & { equal: boolean }

// 延续已有间距时，第二个参照也必须与选区同排或同列，不能借跨行的大图层吸到另一排。
export function neighborSpacing(box: Box, peers: readonly Box[], axis: Axis, edge: number) {
  const cross = axis === 'x' ? 'top' : 'left'
  const extent = axis === 'x' ? 'height' : 'width'
  const start = box[cross]
  const end = start + box[extent]
  const lane = peers.filter(peer => peer[cross] < end && peer[cross] + peer[extent] > start)
  return selectionSpacing(box, lane, axis, edge)
}

// 两轴吸附后，同排邻居可能已经换行。此时回退到普通边线吸附，不在空白处制造磁力。
export function gapLost(gaps: SmartGap[], x?: boolean, y?: boolean) {
  return (x && !gaps.some((g) => g.axis === 'x' && g.equal)) ||
    (y && !gaps.some((g) => g.axis === 'y' && g.equal))
}

// 等比缩放、自由布局限宽和组内触边均可能改变预选落点。只标记最终框实际形成的等距对。
export function smartGaps(frame: TransformFrame, box: Box, tolerance: number, hx = 0, hy = 0): SmartGap[] {
  const { siblings } = frame
  if (!siblings?.length || !(tolerance > 0) || !Number.isFinite(tolerance) || box.width <= 0 || box.height <= 0)
    return []
  const result: SmartGap[] = []
  for (const axis of ['x', 'y'] as const) {
    const { gaps, delta } = neighborSpacing(box, siblings, axis, axis === 'x' ? hx : hy)
    // 最多两侧邻距和一个延续样本，最后一段总是等距对的一端。
    const sample = gaps.at(-1)
    if (!sample) continue
    const length = sample.end - sample.start
    for (const gap of gaps) {
      const value = gap.end - gap.start
      if (value <= 0) continue
      result.push({ ...gap, equal: Math.abs(delta) < 0.001 && Math.abs(value - length) < 0.002 })
    }
  }
  return result
}
