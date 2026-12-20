import { textRunFields, type TextRun, type TextRunStyle } from './model'
import { sameRunStyle, type TextRange } from './richText'

function append(result: TextRun[], start: number, end: number, style: TextRunStyle) {
  if (start >= end || !Object.keys(style).length) return
  const last = result.at(-1)
  if (last?.end === start && sameRunStyle(last.style, style)) last.end = end
  else result.push({ start, end, style })
}

// 按选区与原片段的边界切开。只叠加本次编辑的属性，空白段不存储，相邻同样式段合并。
export function formatRuns(runs: TextRun[], range: TextRange, patch: TextRunStyle | null) {
  const cuts = new Set([range.start, range.end])
  for (const run of runs) {
    cuts.add(run.start)
    cuts.add(run.end)
  }
  const points = [...cuts].sort((a, b) => a - b)
  const result: TextRun[] = []
  let cursor = 0
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]
    const end = points[i]
    while (runs[cursor]?.end <= start) cursor++
    const base = runs[cursor]?.start <= start ? runs[cursor].style : {}
    if (start < range.start || end > range.end) append(result, start, end, base)
    else if (patch) {
      const style = { ...base, ...patch }
      for (const key of textRunFields) if (style[key] === undefined) delete style[key]
      append(result, start, end, style)
    }
  }
  return result
}

export function commonStyle(runs: TextRun[], range: TextRange) {
  let cursor = range.start
  let common: TextRunStyle | undefined
  for (const run of runs) {
    if (run.end <= cursor) continue
    if (run.start > cursor) break
    common ??= { ...run.style }
    for (const key of textRunFields) if (run.style[key] !== common[key]) delete common[key]
    cursor = run.end
    if (cursor >= range.end) return common
  }
  return {}
}
