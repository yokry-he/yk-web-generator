import type { CSSProperties } from 'vue'
import type { ShapeStyle } from './model'

export const defaultPolygon = [50, 0, 100, 38, 82, 100, 18, 100, 0, 38] as const
export const maxVertices = 12

// 与服务端保持一致：百分比整数、不同的顶点、非零有向面积。拒绝稀疏数组和取值器。
export function validShapePoints(value: unknown): value is number[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
    value.length < 6 || value.length > maxVertices * 2 || value.length % 2 ||
    Reflect.ownKeys(value).length !== value.length + 1) return false
  for (let i = 0; i < value.length; i++) {
    const slot = Object.getOwnPropertyDescriptor(value, i)
    if (!slot?.enumerable || !('value' in slot) || !Number.isInteger(slot.value) || slot.value < 0 || slot.value > 100)
      return false
  }
  const seen = new Set<number>()
  let area = 0
  for (let i = 0; i < value.length; i += 2) {
    const next = (i + 2) % value.length
    seen.add(value[i] * 101 + value[i + 1])
    area += value[i] * value[next + 1] - value[next] * value[i + 1]
  }
  return area !== 0 && seen.size === value.length / 2
}

const bounded = (n: number | undefined, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : fallback

export function shapeClip(style: ShapeStyle): string | undefined {
  switch (style.shapeMask) {
    case 'circle': return 'circle(closest-side at 50% 50%)'
    case 'ellipse': return 'ellipse(50% 50% at 50% 50%)'
    case 'rounded': return 'inset(0 round ' + bounded(style.shapeRadius, 0, 50, 16) + '%)'
    case 'diamond': return 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)'
    case 'polygon': {
      const points = validShapePoints(style.shapePoints) ? style.shapePoints : defaultPolygon
      const coords = []
      for (let i = 0; i < points.length; i += 2) coords.push(points[i] + '% ' + points[i + 1] + '%')
      return 'polygon(' + coords.join(', ') + ')'
    }
  }
}

export function photoStyle(style: ShapeStyle): CSSProperties {
  const css: CSSProperties = {}
  if (style.imageFit === 'cover' || style.imageFit === 'contain' || style.imageFit === 'fill')
    css.objectFit = style.imageFit
  const zoom = bounded(style.imageZoom, 100, 400, 100)
  if (zoom !== 100 || style.imageFocusX !== undefined || style.imageFocusY !== undefined) {
    const focus = bounded(style.imageFocusX, 0, 100, 50) + '% ' + bounded(style.imageFocusY, 0, 100, 50) + '%'
    css.objectPosition = focus
    if (zoom !== 100) {
      css.transformOrigin = focus
      css.transform = 'scale(' + zoom / 100 + ')'
    }
  }
  return css
}
