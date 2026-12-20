import type { TransformStyle } from './model'
import type { TransformFrame } from './transform'

type Box = TransformFrame['box']
const angleOf = (el: HTMLElement) => parseFloat(el.style.rotate || el.style.getPropertyValue('rotate')) || 0
export interface RotationSpace {
  x: number
  y: number
  angle: number
}

export function rotateVector(x: number, y: number, angle: number) {
  const radians = angle * Math.PI / 180
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  return { x: c * x - s * y, y: s * x + c * y }
}

export function rotationCenter(box: Box, style: TransformStyle, space?: RotationSpace) {
  const ox = box.width * (style.originX ?? 50) / 100
  const oy = box.height * (style.originY ?? 50) / 100
  const point = rotateVector(box.left + ox, box.top + oy, space?.angle ?? 0)
  return { x: point.x + (space?.x ?? 0), y: point.y + (space?.y ?? 0), ox, oy }
}

// 外接矩形的中心仍是原矩形中心的投影。先撤销祖先旋转，再扣除偏心旋转的位移；
// 直接读取布局宽高，在 45 度时也无需从退化的包围盒反推尺寸。
function localBox(el: HTMLElement, rect: Box, parent?: RotationSpace, own = true) {
  const angle = own ? angleOf(el) : 0
  if (!parent && !angle) return rect
  const css = getComputedStyle(el)
  const width = parseFloat(css.width)
  const height = parseFloat(css.height)
  if (!Number.isFinite(width) || !Number.isFinite(height)) return rect
  const center = rotateVector(
    rect.left + rect.width / 2 - (parent?.x ?? 0),
    rect.top + rect.height / 2 - (parent?.y ?? 0),
    -(parent?.angle ?? 0),
  )
  const [x, y] = el.style.transformOrigin.split(' ')
  const ox = x?.endsWith('%') ? width * parseFloat(x) / 100 : width / 2
  const oy = y?.endsWith('%') ? height * parseFloat(y) / 100 : height / 2
  const offset = rotateVector(width / 2 - ox, height / 2 - oy, angle)
  return { left: center.x - offset.x - ox, top: center.y - offset.y - oy, width, height }
}

export function rotationGeometry(sheet: HTMLElement, container: HTMLElement, bounds: (el: HTMLElement) => Box) {
  const chain: HTMLElement[] = []
  for (let el: HTMLElement | null = container; el && el !== sheet; el = el.parentElement) {
    if (angleOf(el)) chain.unshift(el)
  }
  let space: RotationSpace | undefined
  for (const el of chain) {
    const rect = bounds(el)
    const box = localBox(el, rect, space)
    const angle: number = (space?.angle ?? 0) + angleOf(el)
    const projected = rotateVector(box.left + box.width / 2, box.top + box.height / 2, angle)
    space = { angle, x: rect.left + rect.width / 2 - projected.x, y: rect.top + rect.height / 2 - projected.y }
  }
  return {
    space,
    measure(el: HTMLElement) {
      // 包含块本身的旋转已经计入 space，不可再撤销一次。
      return localBox(el, bounds(el), space, el !== container)
    },
  }
}

export function rotationAngle(start: number, x: number, y: number, endX: number, endY: number,
  snap: boolean, shift: boolean, alt: boolean) {
  if (Math.hypot(x, y) < 1 || Math.hypot(endX, endY) < 1) return start
  // 叉积、点积给出最短有向角，跨越 atan2 的正负半周分界也连续。
  const delta = Math.atan2(x * endY - y * endX, x * endX + y * endY) * 180 / Math.PI
  if (Math.abs(delta) < 0.05) return start
  let angle = start + delta
  const target = Math.round(angle / 15) * 15
  if (!alt && (shift || (snap && Math.abs(angle - target) <= 3))) angle = target
  angle = Math.round(angle * 10) / 10
  return angle > 360 ? angle - 360 : angle < -360 ? angle + 360 : angle
}
