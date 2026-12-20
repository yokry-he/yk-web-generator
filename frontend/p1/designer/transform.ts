import type { DesignNode, Device, NodePatch, NodeStyle } from './model'
import { deviceStyle } from './canvasStyle'
import { resizeAnchors, type TransformStyle } from './model'
import { rotateVector, rotationGeometry, type RotationSpace } from './transformRotation'
import { sizeAxes } from './layout'
import { guideSpan, positionLimit, snapAxis } from './snapping'
import { gapLost, smartGaps } from './smartGap'
import type { Axis, Guide } from './transformRulers'

// 旧的右、下、右下名称供键盘、样式和验收脚本继续使用。
export const resizeDirections = {
  width: [1, 0], height: [0, 1], resize: [1, 1],
  left: [-1, 0], top: [0, -1], 'top-left': [-1, -1], 'top-right': [1, -1], 'bottom-left': [-1, 1],
} as const
export type Handle = 'move' | keyof typeof resizeDirections
type Changes = Pick<NodeStyle, 'width' | 'minHeight' | 'widthPx' | 'heightPx' | 'x' | 'y' | 'freeX' | 'freeY' | 'rotation'>
interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface TransformFrame extends TransformStyle {
  space?: RotationSpace
  box: Box
  parent: Box
  widthBase: number
  free?: boolean
  positioned?: boolean
  widthMode?: NodeStyle['widthMode']
  heightMode?: NodeStyle['heightMode']
  siblings?: readonly Box[]
  guides?: readonly Guide[]
  maxWidth?: number
}

export function transformPatch(
  node: DesignNode,
  device: Device,
  changes: Changes,
  style = deviceStyle(node, device),
): NodePatch | null {
  if (node.locked) return null
  const key = device === 'desktop' ? 'style' : device
  // 引擎整体替换样式；不能把桌面端继承的其他属性写成覆盖。
  const next = { ...node[key] }
  let changed = false
  // 拖动包裹、填充项才把对应轴变为固定；旧值留给属性栏切回，继承的固定模式不重复覆盖。
  for (const { mode, pixels } of sizeAxes) {
    if (changes[pixels] === undefined || style[mode] === 'fixed') continue
    next[mode] = 'fixed'
    changed = true
  }
  for (const field of ['width', 'minHeight', 'widthPx', 'heightPx', 'x', 'y', 'freeX', 'freeY', 'rotation'] as const) {
    if ((field === 'x' || field === 'y') && style.position !== 'absolute') continue
    const value = changes[field]
    if (value === undefined || value === style[field]) continue
    next[field] = value
    changed = true
  }
  return changed ? { [key]: next } : null
}

export function measureTransform(
  sheet: HTMLElement,
  layer: HTMLElement,
  zoom: number,
  absolute: boolean,
  collectSiblings = false,
): TransformFrame | null {
  const container = layer.parentElement
  if (!container || !(zoom > 0) || !Number.isFinite(zoom)) return null
  const origin = sheet.getBoundingClientRect()
  const scale = zoom / 100
  const left = sheet.clientLeft
  const top = sheet.clientTop
  function bounds(el: HTMLElement): Box {
    const rect = el.getBoundingClientRect()
    return {
      left: (rect.left - origin.left) / scale - left,
      top: (rect.top - origin.top) / scale - top,
      width: rect.width / scale,
      height: rect.height / scale,
    }
  }
  const { measure, space } = rotationGeometry(sheet, container, bounds)
  const parent = measure(container)
  const free = container.dataset.flow === 'free'
  absolute ||= free
  const css = getComputedStyle(container)
  const px = (value: string) => parseFloat(value) || 0
  // 绝对定位的包含块为 padding box；普通子项的百分比宽度按内容区或网格单元计算。
  const inset = (side: 'Left' | 'Top' | 'Right' | 'Bottom') =>
    px(css[`border${side}Width`]) + (absolute ? 0 : px(css[`padding${side}`]))
  parent.left += inset('Left')
  parent.top += inset('Top')
  parent.width -= inset('Left') + inset('Right')
  parent.height -= inset('Top') + inset('Bottom')
  const columns = absolute ? 1 : Number(container.dataset.columns) || 1
  const span = Math.min(columns, Number(layer.dataset.columnSpan) || 1)
  const gap = px(css.columnGap)
  // 跨列子项的百分比宽度包含中间的列缝；外侧列缝不在包含块内。
  let widthBase = ((parent.width - (columns - 1) * gap) / columns) * span + (span - 1) * gap
  const box = measure(layer)
  if (columns > 1 && span < columns) {
    // 非等宽网格以浏览器实际轨道为准，避免按 DOM 序号推断跨行、跨列后的起列。
    const tracks = css.gridTemplateColumns?.split(/\s+/) ?? []
    if (tracks.length === columns && tracks.every((value) => value.endsWith('px'))) {
      const widths = tracks.map(px)
      const offset = box.left - parent.left - px(getComputedStyle(layer).marginLeft)
      let start = 0
      let at = 0
      while (start + span < columns && at + widths[start] + gap / 2 < offset) {
        at += widths[start] + gap
        start++
      }
      widthBase = widths.slice(start, start + span).reduce((sum, width) => sum + width, (span - 1) * gap)
    }
  }
  if (!(widthBase > 0) || ![widthBase, ...Object.values(box), ...Object.values(parent)].every(Number.isFinite)) {
    return null
  }
  const frame: TransformFrame = { box, parent, widthBase }
  if (space) frame.space = space
  if (free) frame.free = true
  if (absolute && collectSiblings) {
    // 文档上限 1000 个真实节点。只取直接子项，关联实例的内部画布不参与。
    const siblings: Box[] = []
    const children = container.children
    const count = Math.min(children.length, 1000)
    for (let i = 0; i < count; i++) {
      const el = children[i]
      if (!(el instanceof HTMLElement) || el === layer || !el.dataset.nodeId || el.hidden) continue
      if (el.style.display === 'none' || el.style.visibility === 'hidden' || el.style.opacity === '0') continue
      const rect = measure(el)
      if (rect.width > 0 && rect.height > 0 && Object.values(rect).every(Number.isFinite)) siblings.push(rect)
    }
    frame.siblings = siblings
  }
  return frame
}

const round = (n: number) => Math.round(n * 1000) / 1000
const pixelWidth = (frame: TransformFrame) => !!frame.widthMode && frame.widthMode !== 'percent'
export const pixelHeight = (frame: TransformFrame) => !!frame.heightMode && frame.heightMode !== 'auto'

interface ResizeOptions {
  centered?: boolean
  proportional?: boolean
}

function resizeRange(frame: TransformFrame, axis: Axis, direction: number, centered: boolean) {
  const { box, parent, widthBase, free } = frame
  const horizontal = axis === 'x'
  const start = horizontal ? box.left : box.top
  const size = horizontal ? box.width : box.height
  const offset = start - (horizontal ? parent.left : parent.top)
  const anchor = frame.positioned && frame.resizeAnchor && frame.resizeAnchor !== 'auto'
    ? resizeAnchors.indexOf(frame.resizeAnchor) : -1
  const fixed = anchor < 0 ? undefined : (horizontal ? anchor % 3 : Math.floor(anchor / 3)) / 2
  const pivot = centered ? 0.5 : fixed ?? (direction < 0 ? 1 : 0)
  const origin = start + pivot * size
  const factor = (direction < 0 ? 0 : 1) - pivot
  const pixels = horizontal ? pixelWidth(frame) : pixelHeight(frame)
  let min = pixels ? 1 : horizontal ? widthBase / 100 : 0
  let max = horizontal ? Math.min(widthBase, frame.maxWidth ?? widthBase) : 1600
  if (pixels) max = horizontal ? Math.min(3200, max) : 3200

  // 锚点不动。反向收缩也不能把坐标推过自由布局的可见区或 Y 上限。
  if (pivot && !frame.rotation) {
    const limit = positionLimit(frame, axis)
    min = Math.max(min, size + (offset - limit) / pivot)
    max = Math.min(max, size + offset / pivot)
  }
  if (horizontal && (free || frame.positioned || centered) && pivot < 1 && !frame.rotation)
    max = Math.min(max, (parent.width - offset - pivot * size) / (1 - pivot))

  return { origin, factor, min, max, size, pivot }
}

type Snap = ReturnType<typeof snapAxis>

function result(frame: TransformFrame, box: Box, changes: Changes, x?: Snap, y?: Snap, tolerance = 0, hx = 0, hy = 0) {
  const gaps = smartGaps(frame, box, tolerance, hx, hy)
  const resolved = {
    box,
    changes,
    gaps,
    guideX: x?.guide,
    guideY: y?.guide,
    spanX: x?.guide === undefined ? undefined : guideSpan('x', box, frame.parent, x.peer),
    spanY: y?.guide === undefined ? undefined : guideSpan('y', box, frame.parent, y.peer),
  }
  return { result: resolved, lost: gapLost(gaps, x?.byGap, y?.byGap) }
}

export function transform(
  frame: TransformFrame, handle: Handle, dx: number, dy: number, tolerance: number, options: ResizeOptions = {},
) {
  const first = resolveTransform(frame, handle, dx, dy, tolerance, options, true)
  if (first.lost) return resolveTransform(frame, handle, dx, dy, tolerance, options, false).result
  return first.result
}

function resolveTransform(
  frame: TransformFrame, handle: Handle, dx: number, dy: number, tolerance: number, options: ResizeOptions, spacing: boolean,
) {
  const { parent, widthBase, free } = frame
  const box = { ...frame.box }
  const changes: Changes = {}
  if (!Number.isFinite(dx)) dx = 0
  if (!Number.isFinite(dy)) dy = 0
  const left = box.left - parent.left
  const top = box.top - parent.top
  const percent = (value: number) => round(value * 100 / widthBase)

  if (handle === 'move') {
    const target = { ...box, left: box.left + dx, top: box.top + dy }
    const x = dx ? snapAxis(frame, 'x', target, tolerance, undefined, spacing) : undefined
    const y = dy ? snapAxis(frame, 'y', target, tolerance, undefined, spacing) : undefined
    if (x && round(left) !== round(x.value)) {
      box.left = parent.left + x.value
      if (free) {
        changes.freeX = round(x.value)
        box.width = Math.min(box.width, parent.width - x.value)
      } else changes.x = percent(x.value)
    }
    if (y && round(top) !== round(y.value)) {
      box.top = parent.top + y.value
      changes[free ? 'freeY' : 'y'] = round(y.value)
    }
    return result(frame, box, changes, x, y, tolerance)
  }

  const centered = !!options.centered && frame.positioned !== false
  const [dirX, dirY] = resizeDirections[handle]
  const w = resizeRange(frame, 'x', dirX, centered)
  const h = resizeRange(frame, 'y', dirY, centered)
  // 手柄与固定锚点重合的轴没有力臂，另一轴仍可驱动等比缩放。
  const horizontal = dirX && w.factor
  const vertical = dirY && h.factor
  if (!horizontal) dx = 0
  if (!vertical) dy = 0
  if (!dx && !dy) return result(frame, box, changes)
  const proportional = (options.proportional || frame.lockAspect) && box.width > 0 && box.height > 0
  let width = w.size + (dx ? dx / w.factor : 0)
  let height = h.size + (dy ? dy / h.factor : 0)

  if (proportional) {
    // 同向取相对变化较大的一轴，反向相抵；比较绝对位移会让长条形选区在对角线上突跳。
    const sx = (width - w.size) / w.size
    const sy = (height - h.size) / h.size
    const scale = 1 + Math.max(0, sx, sy) + Math.min(0, sx, sy)
    // 先求两轴可行区间的交集，再挑吸附线，避免裁剪后失真。
    const min = Math.max(w.min / w.size, h.min / h.size)
    const max = Math.min(w.max / w.size, h.max / h.size)
    if (min > max) return result(frame, box, changes)
    w.min = min * w.size
    w.max = max * w.size
    h.min = min * h.size
    h.max = max * h.size
    width = scale * w.size
    height = scale * h.size
  }

  const target = { left: w.origin - w.pivot * width, top: h.origin - h.pivot * height, width, height }
  let x = horizontal && (dx || proportional) && w.min <= w.max
    ? snapAxis(frame, 'x', target, tolerance, w, spacing) : undefined
  let y = vertical && (dy || proportional) && h.min <= h.max
    ? snapAxis(frame, 'y', target, tolerance, h, spacing) : undefined

  if (proportional && (x || y)) {
    // 两条线要求的比例不一致时，选比例改变量更小的一条，不显示未实际对齐的线。
    const byWidth = x && (!y || x.distance / Math.abs(w.factor) / w.size <= y.distance / Math.abs(h.factor) / h.size)
    if (byWidth && x) {
      width = x.value
      height = width * h.size / w.size
      if (y && round(y.value) !== round(height)) y = undefined
    } else if (y) {
      height = y.value
      width = height * w.size / h.size
      if (x && round(x.value) !== round(width)) x = undefined
    }
  } else {
    width = x?.value ?? w.size
    height = y?.value ?? h.size
  }

  if (frame.positioned && frame.rotation) {
    // 锚点和旋转中心可能不同。将锚点位移投回父级，两轴用同一系数裁剪，保持比例。
    const dw = width - w.size
    const dh = height - h.size
    const ox = (frame.originX ?? 50) / 100
    const oy = (frame.originY ?? 50) / 100
    const offset = rotateVector(dw * (w.pivot - ox), dh * (h.pivot - oy), frame.rotation)
    const tx = -ox * dw - offset.x
    const ty = -oy * dh - offset.y
    const limit = (room: number, delta: number) => delta > 1e-8 ? Math.max(0, room / delta) : 1
    const ratio = Math.min(1, limit(left, -tx), limit(top, -ty), limit(positionLimit(frame, 'x') - left, tx),
      limit(positionLimit(frame, 'y') - top, ty), limit(parent.width - left - w.size, tx + dw))
    width = w.size + ratio * dw
    height = h.size + ratio * dh
    if (round(tx * ratio)) {
      box.left += tx * ratio
      if (free) changes.freeX = round(box.left - parent.left)
      else changes.x = percent(box.left - parent.left)
    }
    if (round(ty * ratio)) {
      box.top += ty * ratio
      changes[free ? 'freeY' : 'y'] = round(box.top - parent.top)
    }
  }
  if (round(width) !== round(w.size)) {
    box.width = width
    if (pixelWidth(frame)) changes.widthPx = round(width)
    else changes.width = percent(width)
    if (w.pivot && !frame.rotation) {
      box.left = w.origin - w.pivot * width
      const offset = box.left - parent.left
      if (free) changes.freeX = round(offset)
      else changes.x = percent(offset)
    }
  }
  if (round(height) !== round(h.size)) {
    box.height = height
    if (pixelHeight(frame)) changes.heightPx = round(height)
    else changes.minHeight = round(height)
    if (h.pivot && !frame.rotation) {
      box.top = h.origin - h.pivot * height
      changes[free ? 'freeY' : 'y'] = round(box.top - parent.top)
    }
  }
  return result(frame, box, changes, x, y, tolerance, dirX, dirY)
}
