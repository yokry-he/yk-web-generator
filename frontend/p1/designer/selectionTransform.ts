import { selectionLayers, type Cell } from './selectionDrag'
import { selectionSpacing } from './selectionSpacing'
import { resizeDirections, transformPatch, type Handle, type TransformFrame } from './transform'
import { guideSpan, snapAxis } from './snapping'
import type { Axis } from './transformRulers'
import type { Command, DesignNode, Device, NodeStyle } from './model'

type Box = TransformFrame['box']
type Options = { proportional?: boolean; tolerance?: number }
const round = (v: number) => Number(v.toFixed(6))
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

// frame.box 为纸张坐标下的选区外框。每个手势只读取一次布局，松手才创建补丁。
export function selectionTransform(
  nodes: readonly DesignNode[], cells: Cell[], device: Device, sources: ReadonlyMap<string, DesignNode>,
  frame: TransformFrame, scale: number, handle: Handle, centered = false,
) {
  const { box, parent, widthBase, siblings = [] } = frame
  const selection = selectionLayers(nodes, cells, device, sources, !!frame.free, widthBase)
  if (!selection || !(scale > 0) || !(box.width > 0 && box.height > 0)) return
  const { x, y, unit, maxX, shift } = selection
  const moving = handle === 'move'
  const uniform = !moving && cells.some(c => c.layoutSize)
  const [hx, hy] = moving ? [0, 0] : resizeDirections[handle]
  const layers = selection.layers.map((layer, i) => ({
    ...layer,
    width: cells[i].layoutSize?.width ?? cells[i].rect.width / scale,
    height: cells[i].layoutSize?.height ?? cells[i].rect.height / scale,
    pixelW: !!layer.style.widthMode && layer.style.widthMode !== 'percent',
    pixelH: !!layer.style.heightMode && layer.style.heightMode !== 'auto',
  }))
  if (layers.some(l => !(l.width > 0 && l.height > 0) || !Number.isFinite(l.width + l.height))) return

  function range(axis: Axis, dir: number) {
    const horizontal = axis === 'x'
    const size = horizontal ? box.width : box.height
    const pivot = centered ? 0.5 : dir < 0 ? 1 : 0
    const origin = (horizontal ? box.left : box.top) + pivot * size
    const anchor = origin - (horizontal ? parent.left : parent.top)
    let min = 0
    let max = Infinity
    // 对每一层求同一倍率的可行区间：目标值 = 当前值 + (倍率 - 1) * 斜率。
    function limit(value: number, slope: number, low: number, high: number) {
      // CSS 布局舍入会令同一条固定边的样式坐标和测量值相差不到一屏幕子像素。
      if (Math.abs(slope) < 0.02 / scale && value >= low - 0.02 / scale && value <= high + 0.02 / scale) return
      if (!slope) return
      const a = 1 + (low - value) / slope
      const b = 1 + (high - value) / slope
      min = Math.max(min, Math.min(a, b))
      max = Math.min(max, Math.max(a, b))
    }
    for (const l of layers) {
      const start = horizontal ? l.left * unit : l.top
      const length = horizontal ? l.width : l.height
      const pixels = horizontal ? l.pixelW : l.pixelH
      limit(start, start - anchor, 0, horizontal ? maxX * unit : 3200)
      limit(length, length, pixels ? 1 : horizontal ? widthBase / 100 : 0,
        horizontal ? Math.min(l.style.maxWidth || widthBase, pixels ? 3200 : widthBase) : pixels ? 3200 : 1600)
      if (horizontal) limit(start + length, start + length - anchor, 0, widthBase)
    }
    return { min, max, origin, anchor, size, pivot, factor: (dir < 0 ? 0 : 1) - pivot }
  }
  const w = range('x', hx)
  const h = range('y', hy)

  function resizeCommand(sx: number, sy: number): Command | undefined {
    const commands: Command[] = []
    for (const l of layers) {
      const changes: NodeStyle = {}
      if (sx !== 1) {
        if (!l.inheritsX && Math.abs(l.left * unit - w.anchor) > 0.001)
          changes[x] = round(clamp(w.anchor / unit + (l.left - w.anchor / unit) * sx, 0, maxX))
        if (l.pixelW) changes.widthPx = round(l.width * sx)
        else changes.width = round(l.width * sx * 100 / widthBase)
      }
      if (sy !== 1) {
        if (!l.inheritsY && Math.abs(l.top - h.anchor) > 0.001)
          changes[y] = round(clamp(h.anchor + (l.top - h.anchor) * sy, 0, 3200))
        if (l.pixelH) changes.heightPx = round(l.height * sy)
        else changes.minHeight = round(l.height * sy)
      }
      const patch = transformPatch(l.node, device, changes, l.style)
      if (patch) commands.push({ type: 'patch', id: l.node.id, patch })
    }
    if (commands.length) return { type: 'batch', commands }
  }

  return (dx: number, dy: number, { tolerance = 0, proportional = false }: Options = {}) => {
    proportional ||= uniform
    if (!Number.isFinite(dx)) dx = 0
    if (!Number.isFinite(dy)) dy = 0
    const target = { ...box }
    const guides: { axis: Axis; at: number; peer?: Box }[] = []
    let command: () => Command | undefined
    if (moving) {
      target.left += dx
      target.top += dy
    } else {
      const rx = hx ? dx / (w.size * w.factor) : 0
      const ry = hy ? dy / (h.size * h.factor) : 0
      const ratio = 1 + Math.max(0, rx, ry) + Math.min(0, rx, ry)
      target.width *= proportional ? ratio : 1 + rx
      target.height *= proportional ? ratio : 1 + ry
      target.left = w.origin - w.pivot * target.width
      target.top = h.origin - h.pivot * target.height
    }
    function resolve(axis: Axis, dir: number, r: typeof w, delta: number) {
      const horizontal = axis === 'x'
      const pos = horizontal ? 'left' : 'top'
      const size = horizontal ? 'width' : 'height'
      const raw = moving ? target[pos] - parent[pos] : target[size]
      const min = (proportional ? Math.max(w.min, h.min) : r.min) * r.size
      const max = (proportional ? Math.min(w.max, h.max) : r.max) * r.size
      const disabled = moving ? !delta : (!proportional && !delta) || (!dx && !dy) || !dir || min > max
      if (disabled) return { value: moving ? box[pos] - parent[pos] : r.size, error: Infinity }
      const cross = horizontal ? target.top - box.top : target.left - box.left
      const snap = snapAxis(frame, axis, raw, cross, tolerance, moving ? undefined : { ...r, min, max })
      const factor = moving ? 1 : r.factor
      let distance = snap.guide === undefined ? Infinity : Math.abs((snap.value - raw) * factor)
      if (tolerance > 0 && !centered) {
        const { delta: offset } = selectionSpacing(target, siblings, axis, dir)
        const candidate = raw + offset / factor
        if (Math.abs(offset) <= tolerance && Math.abs(offset) < distance &&
          (moving || (candidate >= min && candidate <= max))) {
          distance = Math.abs(offset)
          snap.value = candidate
          snap.guide = undefined
        }
      }
      if (snap.guide !== undefined) guides.push({ axis, at: snap.guide, peer: snap.peer })
      return { value: snap.value, error: distance / r.size }
    }
    const a = resolve('x', hx, w, dx)
    const b = resolve('y', hy, h, dy)
    if (moving) {
      const move = shift(round(a.value + parent.left - box.left), round(b.value + parent.top - box.top))
      target.left = box.left + move.dx
      target.top = box.top + move.dy
      command = move.command
    } else {
      let sx = a.value / w.size
      let sy = b.value / h.size
      if (proportional) {
        if (hx && (!hy || a.error <= b.error)) sy = sx
        else sx = sy
      }
      target.width = w.size * sx
      target.height = h.size * sy
      target.left = w.origin - w.pivot * target.width
      target.top = h.origin - h.pivot * target.height
      command = () => resizeCommand(sx, sy)
    }
    // 只展示最终落点，避免等比约束或组内成员触边后留下虚假参考线。
    const lines = guides.flatMap(({ axis, at, peer }) => {
      const start = axis === 'x' ? target.left : target.top
      const length = axis === 'x' ? target.width : target.height
      const stops = moving ? [0, 0.5, 1] : [(axis === 'x' ? hx : hy) > 0 ? 1 : 0]
      return stops.some(t => Math.abs(start + t * length - at) < 0.001)
        ? [{ axis, at, ...guideSpan(axis, target, parent, peer) }] : []
    })
    const gaps = tolerance > 0 ? (['x', 'y'] as const).flatMap(axis =>
      selectionSpacing(target, siblings, axis, axis === 'x' ? hx : hy).gaps) : []
    return { box: target, lines, gaps, command }
  }
}
