import type { CSSProperties } from 'vue'
import {
  appearanceNumbers, filterFields, inRange, isHexColor, maxShadows, validChoice, validLayer, type AppearanceNumber,
} from './appearance'
import type { NodeStyle } from './model'
import { gradientAlpha, middleStops } from './gradientLayers'
import './appearance.css'
import { applyBorders } from './borders'

function number(style: NodeStyle, key: AppearanceNumber) {
  const spec = appearanceNumbers[key]
  const value = style[key]
  return inRange(spec, value) ? value : spec.initial
}

// 所有渐变参数都在渲染边界再次检查，不把文档里的任意字符串拼进 background-image。
export function gradientImage(style: NodeStyle, background?: string, cover = false) {
  if (!isHexColor(style.gradientEnd)) return
  const start = isHexColor(style.gradientStart) ? style.gradientStart : isHexColor(background) ? background : '#ffffff'
  const alpha = gradientAlpha(style, cover)
  const colors = [start + alpha]
  for (const stop of middleStops(style)) colors.push(stop.color + alpha + ' ' + stop.position + '%')
  colors.push(style.gradientEnd + alpha)
  if (style.gradientType === 'radial') {
    return `radial-gradient(ellipse at ${number(style, 'gradientX')}% ${number(style, 'gradientY')}%, ${colors.join(', ')})`
  }
  const angle = inRange({ min: 0, max: 360 }, style.gradientAngle) ? style.gradientAngle : 135
  return `linear-gradient(${angle}deg, ${colors.join(', ')})`
}

export function overlayImage(style: NodeStyle) {
  if (!isHexColor(style.overlayColor)) return
  const color = style.overlayColor + Math.round(number(style, 'overlayOpacity') * 255 / 100).toString(16).padStart(2, '0')
  if (style.overlayType === 'solid') return 'linear-gradient(' + color + ', ' + color + ')'
  const end = isHexColor(style.overlayEnd)
    ? style.overlayEnd + Math.round(number(style, 'overlayEndOpacity') * 255 / 100).toString(16).padStart(2, '0')
    : 'transparent'
  if (style.overlayType === 'mesh') {
    const point = (ink: string, x: AppearanceNumber, y: AppearanceNumber) =>
      'radial-gradient(ellipse 85% 100% at ' + number(style, x) + '% ' + number(style, y) + '%, ' + ink + ', transparent)'
    const front = point(color, 'overlayX', 'overlayY')
    return end === 'transparent' ? front : front + ', ' + point(end, 'overlayEndX', 'overlayEndY')
  }
  if (style.overlayType === 'radial') {
    const center = style.overlayX == null && style.overlayY == null ? ''
      : ' at ' + number(style, 'overlayX') + '% ' + number(style, 'overlayY') + '%'
    return 'radial-gradient(ellipse' + center + ', ' + color + ', ' + end + ')'
  }
  return 'linear-gradient(' + number(style, 'overlayAngle') + 'deg, ' + color + ', ' + end + ')'
}

function customShadow(style: NodeStyle, preset?: string) {
  const layers = style.shadows
  if (!Array.isArray(layers) || !layers.length || layers.length > maxShadows) return preset
  const parts: string[] = []
  for (const layer of layers) {
    if (!validLayer(layer)) return preset
    const { x, y, blur, spread, inset, color, opacity } = layer
    const alpha = Math.round((opacity * 255) / 100).toString(16).padStart(2, '0')
    parts.push(`${inset ? 'inset ' : ''}${x}px ${y}px ${blur}px ${spread}px ${color}${alpha}`)
  }
  if (preset && preset !== 'none') parts.push(preset)
  return parts.join(', ')
}

const filterNames = {
  hueRotate: 'hue-rotate', sepia: 'sepia', invert: 'invert',
  filterBlur: 'blur', brightness: 'brightness', contrast: 'contrast', saturation: 'saturate', grayscale: 'grayscale',
}

export function applyAppearance(css: CSSProperties, style: NodeStyle, button: boolean, dim: boolean) {
  // 四角共用一个简写，避免删除一个断点覆盖时浏览器清空其它三角。
  const corners = [style.radiusTopLeft, style.radiusTopRight, style.radiusBottomRight, style.radiusBottomLeft]
  if (corners.some(Number.isFinite)) {
    const base = css.borderRadius ?? (button ? '6px' : '0px')
    css.borderRadius = corners.map((radius) => Number.isFinite(radius) ? radius + 'px' : base).join(' ')
  }
  if (style.shadows) css.boxShadow = customShadow(style, css.boxShadow)
  applyBorders(css, style, button)
  if (style.mask === 'linear' || style.mask === 'radial') {
    const fade = `#000 ${number(style, 'maskStart')}%, transparent 100%`
    const image = style.mask === 'linear'
      ? `linear-gradient(${number(style, 'maskAngle')}deg, ${fade})`
      : `radial-gradient(ellipse closest-side, ${fade})`
    css.maskImage = image
    css.WebkitMaskImage = image
  }
  const filters: string[] = []
  for (const key of filterFields) {
    if (style[key] == null) continue
    const value = number(style, key)
    const spec = appearanceNumbers[key]
    if (value !== spec.initial) filters.push(`${filterNames[key]}(${value}${key === 'hueRotate' ? 'deg' : spec.unit})`)
  }
  if (filters.length) {
    if (dim) filters.push('brightness(var(--yk-appearance-dim, 1))')
    css.filter = filters.join(' ')
  }
  if (style.blendMode && validChoice('blendMode', style.blendMode)) css.mixBlendMode = style.blendMode
  if (style.backgroundBlendMode && validChoice('backgroundBlendMode', style.backgroundBlendMode))
    css.backgroundBlendMode = style.backgroundBlendMode
  if (style.fontStyle && validChoice('fontStyle', style.fontStyle)) css.fontStyle = style.fontStyle
  if (style.textDecoration && validChoice('textDecoration', style.textDecoration)) css.textDecoration = style.textDecoration
  if (style.textTransform && validChoice('textTransform', style.textTransform)) css.textTransform = style.textTransform
  if (style.letterSpacing != null) css.letterSpacing = number(style, 'letterSpacing') + 'px'
  if (style.wordSpacing != null) css.wordSpacing = number(style, 'wordSpacing') + 'px'
}
