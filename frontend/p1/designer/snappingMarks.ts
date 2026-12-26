import type { SmartGap } from './smartGap'
import { precise } from './selectionMeasure'
import type { PaperPoint } from './transformRulers'

// 整排不等距时，仍可识别其中连续的等距段；相隔的同值不能跨越中间的异常间距。
export function distributionRuns(gaps: SmartGap[]) {
  if (gaps.length < 2 || gaps.every(gap => gap.equal)) return gaps
  const same = (a: SmartGap, b?: SmartGap) => b && a.axis === b.axis &&
    precise(a.end - a.start) === precise(b.end - b.start)
  return gaps.map((gap, i) => same(gap, gaps[i - 1]) || same(gap, gaps[i + 1])
    ? { ...gap, equal: true } : gap)
}

export function measureAxes(start: PaperPoint, end: PaperPoint): SmartGap[] {
  const marks: SmartGap[] = []
  if (start.x !== end.x) marks.push({
    axis: 'x', start: Math.min(start.x, end.x), end: Math.max(start.x, end.x), cross: start.y, equal: false,
  })
  if (start.y !== end.y) marks.push({
    axis: 'y', start: Math.min(start.y, end.y), end: Math.max(start.y, end.y), cross: end.x, equal: false,
  })
  return marks
}

interface Area { width: number; height: number }
const px = (n: number) => n + 'px'

// 等距时用虚线串起同一基线上的净距，避免把不同行或不同间距误连成一组。
export function distributionRails(gaps: SmartGap[], scale: number, origin?: PaperPoint) {
  const rails: { left: string; top: string; width?: string; height?: string }[] = []
  for (const axis of ['x', 'y'] as const) {
    const row = gaps.filter(g => g.axis === axis).sort((a, b) => a.start - b.start)
    for (let i = 1; i < row.length; i++) {
      const a = row[i - 1], b = row[i]
      if (!a.equal || !b.equal || precise(a.end - a.start) !== precise(b.end - b.start) ||
          Math.abs(a.cross - b.cross) * scale > 0.5 || (b.start - a.end) * scale < 6) continue
      const horizontal = axis === 'x'
      rails.push({
        left: px((origin?.x ?? 0) + (horizontal ? a.end : a.cross) * scale),
        top: px((origin?.y ?? 0) + (horizontal ? a.cross : a.end) * scale),
        [horizontal ? 'width' : 'height']: px((b.start - a.end) * scale),
      })
    }
  }
  return rails
}

// 标注在反向缩放层内按屏幕像素避让。用等宽数字的保守宽度，不在指针移动时逐个读 DOM。
export function snappingMarks(gaps: SmartGap[], scale: number, origin?: PaperPoint, area?: Area, measuring = false) {
  const labels: { x: number; y: number; half: number }[] = []
  const width = area?.width ?? Infinity
  const height = area?.height ?? Infinity
  function place(x: number, y: number, half: number) {
    if (x < half || x > width - half || y < 11 || y > height - 11) return
    if (labels.some(label => Math.abs(label.x - x) < half + label.half && Math.abs(label.y - y) < 22)) return
    const label = { x, y, half }
    labels.push(label)
    return label
  }
  return [...gaps].sort((a, b) => Number(b.equal) - Number(a.equal)).map(gap => {
    const horizontal = gap.axis === 'x'
    const length = (gap.end - gap.start) * scale
    const value = measuring ? Math.round((gap.end - gap.start) * 10) / 10 : precise(gap.end - gap.start)
    const x = (origin?.x ?? 0) + (horizontal ? gap.start : gap.cross) * scale
    const y = (origin?.y ?? 0) + (horizontal ? gap.cross : gap.start) * scale
    const half = 7 + String(value).length * 4 + (gap.equal ? 7 : 0)
    const midX = x + (horizontal ? length / 2 : 0)
    const midY = y + (horizontal ? 0 : length / 2)
    // 沿线允许往纸内挪，垂直于线则换边，防止压住刻度。斜向测距优先放在三角形外侧。
    let label
    if (midX >= 0 && midX <= width && midY >= 0 && midY <= height && value > 0) {
      const other = measuring && gaps.find(g => g.axis !== gap.axis)
      const side = other ? (gap.cross === other.start ? -1 : 1) : (horizontal ? -1 : 1)
      if (horizontal) {
        const cx = Math.max(half, Math.min(midX, width - half))
        label = place(cx, midY + side * 16, half) ?? place(cx, midY - side * 16, half)
      } else {
        const cy = Math.max(11, Math.min(midY, height - 11))
        const dx = side * (half + 7)
        label = place(midX + dx, cy, half) ?? place(midX - dx, cy, half)
      }
    }
    return {
      gap, value,
      line: { left: px(x), top: px(y), [horizontal ? 'width' : 'height']: px(length) },
      label: label && { left: px(label.x - x), top: px(label.y - y) },
    }
  })
}
