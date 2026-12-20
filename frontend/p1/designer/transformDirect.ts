import { appearanceNumbers, corners } from './appearance'
import { ranges, replaceField } from './inspector'
import { spacingParts, type SpacingPart } from './layout'
import type { DesignNode, Device, NodeKind, NodePatch, NodeStyle } from './model'
import type { TransformFrame } from './transform'

type Box = TransformFrame['box']
type DirectField = SpacingPart | 'radius' | (typeof corners)[number]
export const directRanges = { ...ranges, ...appearanceNumbers }

export interface DirectGrip {
  field: DirectField
  label: string
  initial: number
  x: number
  y: number
  dx: number
  dy: number
  // 条带起点相对选区，右侧和下侧反向增长。
  from?: number
}

// 取首个真实行、列缝隙，不能用子层数量推断换行，也不能把自由定位项当作流式插槽。
function gapCenters(element: HTMLElement, scale: number, style: NodeStyle) {
  const base = element.getBoundingClientRect()
  const centers: Partial<Record<'columnGap' | 'rowGap', number>> = {}
  let previous: DOMRect | undefined
  let rowBottom = -Infinity
  let colRight = -Infinity
  for (const child of element.children) {
    if (!(child instanceof HTMLElement) || child.hidden || child.style.position === 'absolute') continue
    const rect = child.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    if (previous) {
      const right = rect.left >= previous.right - 0.01
      const below = rect.top >= previous.bottom - 0.01
      if (right && rect.top < previous.bottom && previous.top < rect.bottom) {
        centers.columnGap ??= ((colRight + rect.left) / 2 - base.left) / scale
      }
      if (below && rect.left < previous.right && previous.left < rect.right) {
        centers.rowGap ??= ((rowBottom + rect.top) / 2 - base.top) / scale
      }
      if (below && rect.top >= rowBottom && rect.left < previous.left)
        centers.rowGap ??= ((rowBottom + rect.top) / 2 - base.top) / scale
      if (right && rect.left >= colRight && rect.top < previous.top)
        centers.columnGap ??= ((colRight + rect.left) / 2 - base.left) / scale
      if (!style.wrap && (style.columns ?? 0) < 2) break
      if (centers.rowGap !== undefined && centers.columnGap !== undefined) break
    }
    previous = rect
    rowBottom = Math.max(rowBottom, rect.bottom)
    colRight = Math.max(colRight, rect.right)
  }
  return centers
}

export function directGrips(
  element: HTMLElement,
  { width, height }: Box,
  scale: number,
  kind: NodeKind,
  style: NodeStyle,
  boundRadius = false,
) {
  const result: DirectGrip[] = []
  const unit = 1 / scale
  const margin = 11 * unit
  if (width < 2 * margin || height < 2 * margin) return result
  // 旧手柄、中央双击区和已放置的手柄始终优先。以屏幕像素判断碰撞。
  const taken = [
    { x: width, y: height / 2 },
    { x: width / 2, y: height + 8 * unit },
    { x: width / 2, y: height / 2 },
  ]
  if (Math.min(width, height) >= 52 * unit) taken.push({ x: width, y: height })
  function place(grip: DirectGrip) {
    const x = Math.max(margin, Math.min(grip.x, width - margin))
    const y = Math.max(margin, Math.min(grip.y, height - margin))
    if (taken.some((p) => Math.abs(p.x - x) < 23 * unit && Math.abs(p.y - y) < 23 * unit)) return false
    taken.push({ x, y })
    result.push({ ...grip, x, y })
    return true
  }

  const split = boundRadius || corners.some((key) => style[key] !== undefined)
  for (const key of corners) {
    const dx = key.endsWith('Left') ? 1 : -1
    const dy = key.startsWith('radiusTop') ? 1 : -1
    const initial = style[key] ?? style.radius ?? (kind === 'button' ? 6 : 0)
    const inset = Math.max(dx < 0 && dy < 0 ? 24 * unit : 13 * unit,
      Math.min(initial * 0.4 + 8 * unit, width / 4, height / 4))
    const placed = place({
      field: split ? key : 'radius', label: split ? appearanceNumbers[key].label : '圆角', initial, dx, dy,
      x: dx > 0 ? inset : width - inset,
      y: dy > 0 ? inset : height - inset,
    })
    if (placed && !split) break
  }

  if (kind === 'section' || kind === 'form') {
    const centers = gapCenters(element, scale, style)
    for (const { key, short } of spacingParts.gap) {
      const center = centers[key]
      if (center === undefined) continue
      const initial = style[key] ?? style.gap ?? (kind === 'form' ? 16 : 0)
      const horizontal = key === 'columnGap'
      for (const ratio of [0.4, 0.6, 0.25, 0.75, 0.5]) {
        if (place({
          field: key, label: short + '间距', initial, from: center - initial / 2,
          dx: horizontal ? 1 : 0, dy: horizontal ? 0 : 1,
          x: horizontal ? center : width * ratio, y: horizontal ? height * ratio : center,
        })) break
      }
    }
  }

  const border = style.borderWidth ?? 0
  for (const { key, short } of spacingParts.padding) {
    const dx = key === 'paddingLeft' ? 1 : key === 'paddingRight' ? -1 : 0
    const dy = key === 'paddingTop' ? 1 : key === 'paddingBottom' ? -1 : 0
    const initial = style[key] ?? style.padding ?? (kind === 'button' ? (dx ? 22 : 12) : 0)
    const edge = dx < 0 ? width : dy < 0 ? height : 0
    const from = edge + (dx || dy) * border
    const label = short + '内边距'
    const placed = [0.33, 0.67, 0.5, 0.2, 0.8].some((ratio) =>
      place({
        field: key, label, initial, from, dx, dy,
        x: dx ? from + dx * initial / 2 : width * ratio,
        y: dy ? from + dy * initial / 2 : height * ratio,
      }),
    )
    // 短文本的两侧可能被左上圆角和右侧宽度手柄占满，向内避让一个命中区。
    if (!placed && dx && width >= 72 * unit) {
      const x = dx > 0 ? 38 * unit : width - 24 * unit
      place({ field: key, label, initial, from, dx, dy, x, y: height / 2 })
    }
  }
  return result
}

export function projectGrip(grip: DirectGrip, x: number, y: number) {
  const { initial, field, dx, dy } = grip
  // 圆角沿向内的对角线增大，也允许只沿一轴操作。
  const delta = dx && dy ? (Math.abs(x) >= Math.abs(y) ? dx * x : dy * y) : dx * x + dy * y
  const { min, max } = directRanges[field]
  const value = Number.isFinite(delta) && Math.abs(delta) >= 0.5 && !(delta > 0 && initial >= max)
    ? Math.max(min, Math.min(max, Math.round(initial + delta)))
    : initial
  return { grip, value }
}

export type GripPreview = ReturnType<typeof projectGrip>

export function directPatch(node: DesignNode, device: Device, { grip, value }: GripPreview): NodePatch | null {
  if (node.locked || grip.initial === value) return null
  const key = device === 'desktop' ? 'style' : device
  return { [key]: replaceField(node[key], grip.field, value) }
}
