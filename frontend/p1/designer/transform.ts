import type { DesignNode, Device, NodePatch, NodeStyle } from './model'
import { deviceStyle } from './canvasStyle'
import { guideSpan, snapAxis } from './snapping'
import type { Axis, Guide } from './transformRulers'

export type Handle = 'move' | 'width' | 'height' | 'resize'
type Changes = Pick<NodeStyle, 'width' | 'minHeight' | 'x' | 'y'>
interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface TransformFrame {
  box: Box
  parent: Box
  widthBase: number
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
  for (const field of ['width', 'minHeight', 'x', 'y'] as const) {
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
  function measure(el: HTMLElement): Box {
    const rect = el.getBoundingClientRect()
    return {
      left: (rect.left - origin.left) / scale - left,
      top: (rect.top - origin.top) / scale - top,
      width: rect.width / scale,
      height: rect.height / scale,
    }
  }
  const parent = measure(container)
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
  const widthBase = (parent.width - (columns - 1) * px(css.columnGap)) / columns
  const box = measure(layer)
  if (!(widthBase > 0) || ![widthBase, ...Object.values(box), ...Object.values(parent)].every(Number.isFinite)) {
    return null
  }
  const frame: TransformFrame = { box, parent, widthBase }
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

// 与父级、同级竞争最近目标；参考线坐标在纸张上，实际写入仍受原尺寸和定位边界约束。
function snapWithGuides(
  frame: TransformFrame, axis: Axis, moving: boolean, delta: number, cross: number, tolerance: number,
) {
  let best = snapAxis(frame, axis, moving, delta, cross, tolerance)
  if (!frame.guides?.length || !(tolerance > 0)) return best
  const pos = axis === 'x' ? 'left' : 'top'
  const origin = moving ? frame.parent[pos] : frame.box[pos]
  const size = axis === 'x' ? frame.box.width : frame.box.height
  const insets = moving ? [0, size / 2, size] : [0]
  const raw = best.initial + delta
  let closest = best.guide === undefined ? tolerance : Math.abs(raw - best.value)
  for (const guide of frame.guides) {
    if (guide.axis !== axis) continue
    for (const inset of insets) {
      const value = guide.at - origin - inset
      const gap = Math.abs(raw - value)
      if (!Number.isFinite(gap) || gap > closest) continue
      if (axis === 'x' && moving && inset && value + size > frame.parent.width) continue
      const bounded = snapAxis(frame, axis, moving, value - best.initial, cross, 0)
      if (round(bounded.value) !== round(value)) continue
      best = { ...bounded, guide: guide.at }
      closest = gap
    }
  }
  return best
}

export function transform(frame: TransformFrame, handle: Handle, dx: number, dy: number, tolerance: number) {
  const { parent, widthBase } = frame
  const box = { ...frame.box }
  const changes: Changes = {}
  const moving = handle === 'move'
  if (handle === 'height' || !Number.isFinite(dx)) dx = 0
  if (handle === 'width' || !Number.isFinite(dy)) dy = 0
  const x = dx ? snapWithGuides(frame, 'x', moving, dx, dy, tolerance) : undefined
  const y = dy ? snapWithGuides(frame, 'y', moving, dy, dx, tolerance) : undefined
  if (x && round(x.initial) !== round(x.value)) {
    if (moving) box.left = parent.left + x.value
    else box.width = x.value
    changes[moving ? 'x' : 'width'] = round((x.value * 100) / widthBase)
  }
  if (y && round(y.initial) !== round(y.value)) {
    if (moving) box.top = parent.top + y.value
    else box.height = y.value
    changes[moving ? 'y' : 'minHeight'] = round(y.value)
  }
  return {
    box,
    changes,
    guideX: x?.guide,
    guideY: y?.guide,
    spanX: x?.guide === undefined ? undefined : guideSpan('x', box, parent, x.peer),
    spanY: y?.guide === undefined ? undefined : guideSpan('y', box, parent, y.peer),
  }
}
