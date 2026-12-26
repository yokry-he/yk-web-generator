import { splitGridTrack } from './gridTrack'
import { gridTrackKeys, type NodeStyle } from './model'

export function trackWeights(style: NodeStyle) {
  return gridTrackKeys.slice(0, style.columns ?? 0).map(key => style[key] ?? 1)
}

// 以按下时的可分配宽度计算位移，剔除所有列间距，不累加逐帧取整误差。
export function trackShift(weights: number[], index: number, available: number, delta: number) {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  if (!(available > 0) || !Number.isFinite(available) || !Number.isFinite(delta)
    || !weights[index] || !weights[index + 1] || Math.abs(delta) < 0.5) return {}
  const unit = available / total
  const width = weights[index] * unit
  const span = width + weights[index + 1] * unit
  // 与画布共用整数 fr 约束。放大示意图的计算尺度，避免半像素容差吞掉窄列的精调。
  const scale = Math.max(1, 1000 / span)
  return splitGridTrack({
    weights, index, start: 0, gap: 0, width: width * scale, span: span * scale,
  }, (width + delta) * scale).patch
}

export function trackKey(weights: number[], index: number, key: string, coarse: boolean) {
  const step = coarse ? 100 : 10
  const shifts: Record<string, number> = {
    ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, Home: -1000, End: 1000,
  }
  if (!Object.hasOwn(shifts, key)) return
  // 方向键以相邻两列合计宽度的 1% 为目标步长，不随面板宽度变化。
  const pair = weights[index] + weights[index + 1]
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  return trackShift(weights, index, 1000 * total / pair, shifts[key])
}

export function mergeTracks(local: NodeStyle | undefined, inherited: NodeStyle | undefined, patch: NodeStyle) {
  const next = { ...local }
  for (const key of gridTrackKeys) {
    if (patch[key] === undefined) continue
    if (patch[key] === (inherited?.[key] ?? 1)) delete next[key]
    else next[key] = patch[key]
  }
  return next
}
