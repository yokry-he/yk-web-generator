import { inRange, isHexColor } from './appearance'
import type { GradientStop, NodeStyle } from './model'

export const maxGradientStops = 6
const percent = { min: 0, max: 100 }

// 文档校验和访客渲染使用同一白名单。读取数据属性而不是执行来自调用方的访问器。
export function validGradientStops(value: unknown): value is GradientStop[] {
  if (!Array.isArray(value) || value.length > maxGradientStops || Object.getPrototypeOf(value) !== Array.prototype ||
    Reflect.ownKeys(value).length !== value.length + 1) return false
  let previous = 0
  for (let i = 0; i < value.length; i++) {
    const slot = Object.getOwnPropertyDescriptor(value, i)
    const item = slot?.value
    if (!slot?.enumerable || !item || typeof item !== 'object' ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(item)) || Reflect.ownKeys(item).length !== 2) return false
    const color = Object.getOwnPropertyDescriptor(item, 'color')
    const position = Object.getOwnPropertyDescriptor(item, 'position')
    if (!color?.enumerable || !isHexColor(color.value) || !position?.enumerable ||
      !inRange(percent, position.value) || position.value < previous) return false
    previous = position.value
  }
  return true
}

export function sameGradientStops(a?: GradientStop[], b?: GradientStop[]) {
  return a === b || !!a && !!b && a.length === b.length &&
    a.every((stop, i) => stop.position === b[i].position && stop.color === b[i].color)
}

export function middleStops(style: NodeStyle) {
  const stops = validGradientStops(style.gradientStops) ? style.gradientStops.slice() : []
  if (isHexColor(style.gradientMiddle)) {
    const position = inRange(percent, style.gradientStop) ? style.gradientStop : 50
    stops.unshift({ color: style.gradientMiddle, position })
    stops.sort((a, b) => a.position - b.position)
  }
  return stops
}

// 从最宽的颜色区间插入一个插值色标，同位置色标仍可用于硬边过渡。
export function insertStop(style: NodeStyle, start: string) {
  const stops = style.gradientStops ?? []
  if (!style.gradientEnd || stops.length >= maxGradientStops) return
  const points = [{ color: start, position: 0 }, ...middleStops(style), { color: style.gradientEnd, position: 100 }]
  let index = 0
  for (let i = 1; i < points.length - 1; i++) {
    if (points[i + 1].position - points[i].position > points[index + 1].position - points[index].position) index = i
  }
  const a = points[index]
  const b = points[index + 1]
  const position = Math.round((a.position + b.position) * 50) / 100
  const color = '#' + [1, 3, 5].map(i => {
    const channel = (hex: string) => parseInt(hex.slice(i, i + 2), 16)
    return Math.round((channel(a.color) + channel(b.color)) / 2).toString(16).padStart(2, '0')
  }).join('')
  const item = { color, position }
  const next = [...stops, item].sort((a, b) => a.position - b.position)
  return { next, index: next.indexOf(item) }
}

export function gradientAlpha(style: NodeStyle, cover: boolean) {
  const opacity = inRange(percent, style.gradientOpacity) ? style.gradientOpacity : cover ? 60 : 100
  return opacity === 100 ? '' : Math.round(opacity * 255 / 100).toString(16).padStart(2, '0')
}
