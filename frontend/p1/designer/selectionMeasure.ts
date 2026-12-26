import type { SmartGap } from './smartGap'
import { layerDistance, type LayerDistance } from './transformRulers'

export const selectedLayers = '.yk-canvas-selected,.yk-canvas-additional'
export const precise = (n: number) => Math.round(n * 100) / 100

export interface LayerComparison extends LayerDistance {
  bounds?: DOMRect
  target?: DOMRect
  count?: number
  detail?: string
}

export function paperRect(rect: DOMRect, paper: DOMRect, scale: number) {
  return new DOMRect((rect.left - paper.left) / scale, (rect.top - paper.top) / scale,
    rect.width / scale, rect.height / scale)
}

// 使用渲染外框，旋转、跨容器和百分比布局都不需要反推样式坐标。
export function readSelection(sheet: HTMLElement, scale: number) {
  const layers = sheet.querySelectorAll(selectedLayers)
  if (!layers.length || !(scale > 0) || !Number.isFinite(scale)) return
  const paper = sheet.getBoundingClientRect()
  const boxes: DOMRect[] = []
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const el of layers) {
    if (el.closest('[hidden]')) continue
    const rect = el.getBoundingClientRect()
    if (layers.length > 1 && (!rect.width || !rect.height)) continue
    const box = paperRect(rect, paper, scale)
    boxes.push(box)
    left = Math.min(left, box.left)
    right = Math.max(right, box.right)
    top = Math.min(top, box.top)
    bottom = Math.max(bottom, box.bottom)
  }
  if (!boxes.length) return
  return { paper, boxes, bounds: new DOMRect(left, top, right - left, bottom - top) }
}

function alignment(boxes: DOMRect[]) {
  const same = (get: (box: DOMRect) => number) => {
    const first = get(boxes[0])
    return boxes.every(box => Math.abs(get(box) - first) < 0.005)
  }
  const x = same(b => b.left) ? '左对齐' : same(b => b.right) ? '右对齐'
    : same(b => b.left + b.width / 2) ? '水平居中' : ''
  const y = same(b => b.top) ? '顶对齐' : same(b => b.bottom) ? '底对齐'
    : same(b => b.top + b.height / 2) ? '垂直居中' : ''
  return [x, y].filter(Boolean).join(' · ')
}

export function compareBounds(bounds: DOMRect, target: DOMRect, count: number): LayerComparison {
  const contains = (a: DOMRect, b: DOMRect) =>
    a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom
  const nested = contains(bounds, target) || contains(target, bounds)
  const overlap = bounds.right > target.left && target.right > bounds.left &&
    bounds.bottom > target.top && target.bottom > bounds.top
  const relation = nested ? '内边距' : overlap ? '外框重叠' : ''
  return {
    ...layerDistance(new DOMRect(), bounds, target, 1), bounds, target, count,
    detail: [relation, alignment([bounds, target])].filter(Boolean).join(' · '),
  }
}

// 只有整排或整列共享投影，才把相邻净距放在同一基线上比较。
export function selectionIntervals(boxes: DOMRect[]) {
  const gaps: SmartGap[] = []
  if (boxes.length < 2) return { gaps, detail: '' }
  const aligned = alignment(boxes)
  for (const axis of ['x', 'y'] as const) {
    const horizontal = axis === 'x'
    const start = horizontal ? 'left' : 'top'
    const end = horizontal ? 'right' : 'bottom'
    const near = Math.max(...boxes.map(b => horizontal ? b.top : b.left))
    const far = Math.min(...boxes.map(b => horizontal ? b.bottom : b.right))
    if (far <= near) continue
    const row = [...boxes].sort((a, b) => a[start] - b[start])
    const sizes = row.slice(1).map((b, i) => b[start] - row[i][end])
    const min = Math.min(...sizes)
    const max = Math.max(...sizes)
    if (min < -0.005) return { gaps, detail: ['外框重叠', aligned].filter(Boolean).join(' · ') }
    const equal = boxes.length > 2 && precise(min) === precise(max)
    const label = horizontal ? '横向' : '纵向'
    const range = precise(min) === precise(max) ? precise(min) : precise(min) + '–' + precise(max)
    const info = label + (equal ? '等距 ' : '间距 ') + range + ' px'
    // 大选区仍统计全部间距，避免为千层选区创建上千个标记。
    if (sizes.length <= 32) {
      sizes.forEach((size, i) => {
        if (precise(size) > 0)
          gaps.push({ axis, start: row[i][end], end: row[i + 1][start], cross: (near + far) / 2, equal })
      })
    }
    return { gaps, detail: [info, aligned].filter(Boolean).join(' · ') }
  }
  return { gaps, detail: aligned }
}
