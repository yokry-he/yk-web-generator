import { gridTrackKeys, type GridTrack, type NodeStyle } from './model'

export interface GridDivider {
  index: number
  weights: number[]
  gap: number
  start: number
  width: number
  span: number
}

const pixels = (s: string) => parseFloat(s) || 0

// 只认浏览器已解析的显式列。子层可能跨列、缺席或绝对定位，不能据其边缘反推轨道。
export function gridDividers(css: CSSStyleDeclaration, style: NodeStyle): GridDivider[] {
  const count = style.columns ?? 0
  if (style.freeLayout || count < 2 || count > gridTrackKeys.length || css.display !== 'grid') return []
  const columns = css.gridTemplateColumns.trim().split(/\s+/)
  if (columns.length !== count || columns.some(s => !/^\d+(?:\.\d+)?px$/.test(s) || !pixels(s))) return []
  const widths = columns.map(pixels)
  const weights = gridTrackKeys.slice(0, count).map(key => style[key] ?? 1)
  const gap = pixels(css.columnGap)
  let start = pixels(css.borderLeftWidth) + pixels(css.paddingLeft)
  return widths.slice(0, -1).map((width, index) => {
    const divider = { index, weights, gap, start, width, span: width + widths[index + 1] }
    start += width + gap
    return divider
  })
}

export function splitGridTrack(track: GridDivider, target: number) {
  const { index, weights, span, width } = track
  const sum = weights[index] + weights[index + 1]
  let total = sum
  let left = weights[index]
  let error = Infinity
  const patch: Partial<Record<GridTrack, number>> = {}
  // schema 2 仅允许 1..100 的整数 fr。先尝试只改相邻列；精度不足时等比换算
  // 全部可见列，保证其他列的占比完全不变（如 1:1:1 可调为 3:1:2）。
  if (Number.isFinite(target) && Math.abs(target - width) >= 0.5) {
    const fraction = Math.max(0, Math.min(1, target / span))
    const increases = target > width
    for (let n = 2; n <= 200; n++) {
      if (weights.some((w, k) => k !== index && k !== index + 1 &&
        (w * n % sum !== 0 || w * n > 100 * sum))) continue
      // 至少向请求方向走一档，避免大画布上的方向键因不足一个整数单位而失效。
      const current = weights[index] * n / sum
      const min = Math.max(1, n - 100, increases ? Math.floor(current) + 1 : 1)
      const max = Math.min(100, n - 1, increases ? 100 : Math.ceil(current) - 1)
      if (min > max) continue
      const next = Math.max(min, Math.min(max, Math.round(n * fraction)))
      const distance = Math.abs(next / n - fraction)
      if (n !== sum && distance >= error) continue
      if (n === sum && distance > error && distance * span >= 0.5) continue
      error = distance
      total = n
      left = next
      if (n === sum && distance * span < 0.5 && fraction > 0 && fraction < 1) break
    }
  }
  const right = total - left
  weights.forEach((w, k) => {
    const next = k === index ? left : k === index + 1 ? right : w * total / sum
    if (next !== w) patch[gridTrackKeys[k]] = next
  })
  return { left, right, width: error === Infinity ? width : span * left / total, patch }
}
