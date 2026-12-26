import { appearanceNumbers, corners } from './appearance'
import { gridDividers, splitGridTrack, type GridDivider } from './gridTrack'
import { ranges, replaceField } from './inspector'
import { marginEdges, spacingParts, type SpacingEdge } from './layout'
import { gridTrackKeys, type GridTrack, type DesignNode, type Device, type NodeKind, type NodePatch, type NodeStyle } from './model'
import type { TransformFrame } from './transform'

type Box = TransformFrame['box']
type DirectField = SpacingEdge | (typeof marginEdges)[number]['key'] | 'radius' | (typeof corners)[number] | GridTrack
const marginRange = { min: 0, max: 320 }
// End 由覆盖层统一派发，实际像素上限由每对列的可用宽度决定。
const trackRange = { min: 0, max: Number.MAX_SAFE_INTEGER }
export const directRanges = {
  ...ranges, ...appearanceNumbers,
  track1: trackRange, track2: trackRange, track3: trackRange,
  track4: trackRange, track5: trackRange, track6: trackRange,
  marginTop: marginRange, marginRight: marginRange, marginBottom: marginRange, marginLeft: marginRange,
}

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
  outside?: boolean
  track?: GridDivider
}

const pixels = (value: string) => parseFloat(value) || 0

// 取首个真实行、列缝隙，不能用子层数量推断换行，也不能把自由定位项当作流式插槽。
function gapCenters(element: HTMLElement, scale: number, style: NodeStyle, css: CSSStyleDeclaration) {
  const centers: Partial<Record<'columnGap' | 'rowGap', number>> = {}
  if (style.freeLayout) return centers
  // 网格直接读取已解析的轨道，跨列、非等宽列和未填满单元格的内容不能代表列宽。
  if (css.display === 'grid') {
    const cols = css.gridTemplateColumns.split(/\s+/)
    const rows = css.gridTemplateRows.split(/\s+/)
    if (cols.length > 1 && cols[0].endsWith('px'))
      centers.columnGap = pixels(css.borderLeftWidth) + pixels(css.paddingLeft) + pixels(cols[0]) + pixels(css.columnGap) / 2
    if (rows.length > 1 && rows[0].endsWith('px'))
      centers.rowGap = pixels(css.borderTopWidth) + pixels(css.paddingTop) + pixels(rows[0]) + pixels(css.rowGap) / 2
    if (cols[0].endsWith('px') && (rows[0].endsWith('px') || rows[0] === 'none')) return centers
  }
  const base = element.getBoundingClientRect()
  let previous: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'> | undefined
  let rowBottom = -Infinity
  let colRight = -Infinity
  for (const child of element.children) {
    if (!(child instanceof HTMLElement) || child.hidden || child.style.position === 'absolute') continue
    const box = child.getBoundingClientRect()
    if (!box.width || !box.height) continue
    const item = getComputedStyle(child)
    if (item.position === 'absolute' || item.position === 'fixed') continue
    const rect = {
      left: box.left - pixels(item.marginLeft) * scale,
      right: box.right + pixels(item.marginRight) * scale,
      top: box.top - pixels(item.marginTop) * scale,
      bottom: box.bottom + pixels(item.marginBottom) * scale,
    }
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
  positioned = style.position === 'absolute',
) {
  const result: DirectGrip[] = []
  const unit = 1 / scale
  const margin = 11 * unit
  if (width < 2 * margin || height < 2 * margin) return result
  // 尺寸手柄、中央双击区和已放置的手柄始终优先。以屏幕像素判断碰撞。
  const taken = [
    { x: width, y: height / 2 },
    { x: width / 2, y: positioned ? height : height + 8 * unit },
    { x: width / 2, y: height / 2 },
  ]
  if (positioned) {
    taken.push({ x: 0, y: height / 2 }, { x: width / 2, y: 0 },
      { x: 0, y: 0 }, { x: width, y: 0 }, { x: 0, y: height }, { x: width, y: height })
  } else if (Math.min(width, height) >= 52 * unit) taken.push({ x: width, y: height })
  function place(grip: DirectGrip) {
    // 外距不足一个命中区时向内收，不能让零外距手柄撑开画布或被边缘截断。
    const room = grip.outside ? grip.initial : 0
    const x = Math.max(margin - (grip.dx < 0 ? room : 0), Math.min(grip.x, width - margin + (grip.dx > 0 ? room : 0)))
    const y = Math.max(margin - (grip.dy < 0 ? room : 0), Math.min(grip.y, height - margin + (grip.dy > 0 ? room : 0)))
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
    const inset = Math.max(positioned || (dx < 0 && dy < 0) ? 24 * unit : 13 * unit,
      Math.min(initial * 0.4 + 8 * unit, width / 4, height / 4))
    const placed = place({
      field: split ? key : 'radius', label: split ? appearanceNumbers[key].label : '圆角', initial, dx, dy,
      x: dx > 0 ? inset : width - inset,
      y: dy > 0 ? inset : height - inset,
    })
    if (placed && !split) break
  }

  let dividers: GridDivider[] = []
  if (kind === 'section' || kind === 'form') {
    const css = getComputedStyle(element)
    const centers = gapCenters(element, scale, style, css)
    if (kind === 'section') dividers = gridDividers(css, style)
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

  for (const { key, short } of spacingParts.padding) {
    const dx = key === 'paddingLeft' ? 1 : key === 'paddingRight' ? -1 : 0
    const dy = key === 'paddingTop' ? 1 : key === 'paddingBottom' ? -1 : 0
    const initial = style[key] ?? style.padding ?? (kind === 'button' ? (dx ? 22 : 12) : 0)
    const edge = dx < 0 ? width : dy < 0 ? height : 0
    const side = dx ? (dx > 0 ? 'Left' : 'Right') : (dy > 0 ? 'Top' : 'Bottom')
    const border = style[`border${side}Width`] ?? style.borderWidth ?? 0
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
      const offsets = positioned ? [24, 48] : [dx > 0 ? 38 : 24]
      for (const inset of offsets) {
        if (inset * unit >= width / 2) break
        const x = dx > 0 ? inset * unit : width - inset * unit
        if (place({ field: key, label, initial, from, dx, dy, x, y: height / 2 })) break
      }
    }
  }
  if (!positioned) {
    for (const { key, short } of marginEdges) {
      const dx = key === 'marginLeft' ? -1 : key === 'marginRight' ? 1 : 0
      const dy = key === 'marginTop' ? -1 : key === 'marginBottom' ? 1 : 0
      const initial = style[key] ?? 0
      const from = dx > 0 ? width : dy > 0 ? height : 0
      const grip = { field: key, label: short + '外边距', initial, from, dx, dy, outside: true }
      const placed = [0.67, 0.33, 0.8, 0.2, 0.5].some((ratio) => place({
        ...grip,
        x: dx ? from + dx * initial / 2 : width * ratio,
        y: dy ? from + dy * initial / 2 : height * ratio,
      }))
      if (!placed && dx && width >= 180 * unit) {
        const inset = 62 * unit
        place({ ...grip, x: dx < 0 ? inset : width - inset, y: height / 2 })
      }
    }
  }
  for (const track of dividers) {
    const x = track.start + track.width + track.gap / 2
    for (const y of [16 * unit, height - 16 * unit, height * 0.25, height * 0.75, height / 2]) {
      if (place({
        field: gridTrackKeys[track.index], label: '第' + (track.index + 1) + '列宽',
        x, y, dx: 1, dy: 0, from: track.start, initial: track.width, track,
      })) break
    }
  }
  return result
}

export interface GripPreview {
  grip: DirectGrip
  value: number
  paired?: boolean
  split?: ReturnType<typeof splitGridTrack>
}

export function projectGrip(grip: DirectGrip, x: number, y: number): GripPreview {
  const { initial, field, dx, dy } = grip
  if (grip.track) {
    const split = splitGridTrack(grip.track, initial + x)
    return { grip, value: Math.round(split.width), split }
  }
  // 圆角沿向内的对角线增大，也允许只沿一轴操作。
  const delta = dx && dy ? (Math.abs(x) >= Math.abs(y) ? dx * x : dy * y) : dx * x + dy * y
  const { min, max } = directRanges[field]
  const value = Number.isFinite(delta) && Math.abs(delta) >= 0.5 && !(delta > 0 && initial >= max)
    ? Math.max(min, Math.min(max, Math.round(initial + delta)))
    : initial
  return { grip, value }
}

const opposite: Partial<Record<DirectField, DirectField>> = {
  paddingLeft: 'paddingRight', paddingRight: 'paddingLeft', paddingTop: 'paddingBottom', paddingBottom: 'paddingTop',
  marginLeft: 'marginRight', marginRight: 'marginLeft', marginTop: 'marginBottom', marginBottom: 'marginTop',
  rowGap: 'columnGap', columnGap: 'rowGap',
}
export function pairGrip(preview: GripPreview, paired: boolean) {
  if (paired && opposite[preview.grip.field]) preview.paired = true
  return preview
}

export function directPatch(node: DesignNode, device: Device, { grip, value, split, paired }: GripPreview): NodePatch | null {
  if (node.locked) return null
  const key = device === 'desktop' ? 'style' : device
  if (grip.track) {
    const { patch } = split && value === Math.round(split.width) ? split : splitGridTrack(grip.track, value)
    return Object.keys(patch).length ? { [key]: { ...node[key], ...patch } } : null
  }
  if (grip.initial === value) return null
  const next = replaceField(node[key], grip.field, value)
  const other = paired && opposite[grip.field]
  return { [key]: other ? replaceField(next, other, value) : next }
}
