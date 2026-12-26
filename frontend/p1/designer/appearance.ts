import type { AdvancedAppearance, NodeStyle, ShadowLayer } from './model'

export const corners = ['radiusTopLeft', 'radiusTopRight', 'radiusBottomLeft', 'radiusBottomRight'] as const
export const gradientFields = [
  'gradientType', 'gradientStart', 'gradientMiddle', 'gradientStop', 'gradientStops', 'gradientX', 'gradientY', 'gradientOpacity',
] as const
export const filterFields = ['filterBlur', 'brightness', 'contrast', 'saturation', 'grayscale', 'hueRotate', 'sepia', 'invert'] as const
export const maskFields = ['blendMode', 'backgroundBlendMode', 'mask', 'maskAngle', 'maskStart'] as const
export const typography = ['letterSpacing', 'wordSpacing', 'fontStyle', 'textDecoration', 'textTransform'] as const
export const maxShadows = 4
export const overlayFields = ['overlayColor', 'overlayType', 'overlayOpacity', 'overlayEnd', 'overlayEndOpacity', 'overlayAngle', 'overlayX', 'overlayY', 'overlayEndX', 'overlayEndY'] as const

function numeric(label: string, min: number, max: number, initial: number, unit = 'px', step = 1) {
  return { label, min, max, initial, unit, step }
}

export const appearanceNumbers = {
  overlayOpacity: numeric('叠加强度', 0, 100, 45, '%'),
  overlayEndOpacity: numeric('终色强度', 0, 100, 45, '%'),
  overlayX: numeric('叠加中心 X', 0, 100, 50, '%'),
  overlayY: numeric('叠加中心 Y', 0, 100, 50, '%'),
  overlayEndX: numeric('终色中心 X', 0, 100, 85, '%'),
  overlayEndY: numeric('终色中心 Y', 0, 100, 80, '%'),
  overlayAngle: numeric('叠加角度', 0, 360, 0, '°'),
  radiusTopLeft: numeric('左上圆角', 0, 200, 0),
  radiusTopRight: numeric('右上圆角', 0, 200, 0),
  radiusBottomLeft: numeric('左下圆角', 0, 200, 0),
  radiusBottomRight: numeric('右下圆角', 0, 200, 0),
  gradientStop: numeric('中间色位置', 0, 100, 50, '%'),
  gradientOpacity: numeric('渐变不透明度', 0, 100, 100, '%'),
  gradientX: numeric('渐变中心 X', 0, 100, 50, '%'),
  gradientY: numeric('渐变中心 Y', 0, 100, 50, '%'),
  maskAngle: numeric('蒙版角度', 0, 360, 180, '°'),
  maskStart: numeric('淡出起点', 0, 100, 40, '%'),
  filterBlur: numeric('图层模糊', 0, 32, 0, 'px', 0.1),
  brightness: numeric('亮度', 0, 200, 100, '%', 0.1),
  contrast: numeric('对比度', 0, 200, 100, '%', 0.1),
  saturation: numeric('饱和度', 0, 300, 100, '%', 0.1),
  grayscale: numeric('灰度', 0, 100, 0, '%', 0.1),
  hueRotate: numeric('色相旋转', -180, 180, 0, '°', 0.1),
  sepia: numeric('复古色调', 0, 100, 0, '%', 0.1),
  invert: numeric('反相', 0, 100, 0, '%', 0.1),
  letterSpacing: numeric('字距', -5, 32, 0, 'px', 0.1),
  wordSpacing: numeric('词距', 0, 64, 0, 'px', 0.5),
}
export const shadowNumbers = {
  x: numeric('水平偏移', -200, 200, 0),
  y: numeric('垂直偏移', -200, 200, 6),
  blur: numeric('模糊半径', 0, 120, 16),
  spread: numeric('扩展半径', -100, 100, 0),
  opacity: numeric('不透明度', 0, 100, 18, '%'),
}

function choice<T extends string>(label: string, initial: NoInfer<T>, names: Record<T, string>) {
  const options = (Object.keys(names) as T[]).map((value) => ({ value, label: names[value] }))
  return { label, initial, options }
}
const blendModes = {
  normal: '正常', multiply: '正片叠底', screen: '滤色', overlay: '叠加',
  darken: '变暗', lighten: '变亮', 'soft-light': '柔光', difference: '差值',
}
export const appearanceChoices = {
  overlayType: choice('叠加方式', 'linear', { linear: '线性渐变', radial: '径向渐变', solid: '均匀填充', mesh: '双点自由渐变' }),
  gradientType: choice('渐变类型', 'linear', { linear: '线性', radial: '径向' }),
  mask: choice('蒙版', 'none', { none: '无蒙版', linear: '线性淡出', radial: '径向淡出' }),
  blendMode: choice('混合模式', 'normal', blendModes),
  backgroundBlendMode: choice('背景混合模式', 'normal', blendModes),
  fontStyle: choice('字形', 'normal', { normal: '常规', italic: '斜体' }),
  textDecoration: choice('文字装饰', 'none', { none: '无', underline: '下划线', 'line-through': '删除线' }),
  textTransform: choice('大小写', 'none', {
    none: '原样', uppercase: '全部大写', lowercase: '全部小写', capitalize: '首字母大写',
  }),
}
export type AppearanceChoice = keyof typeof appearanceChoices
export type AppearanceNumber = keyof typeof appearanceNumbers
export type AppearanceField = keyof AdvancedAppearance
export type AppearancePanel = 'corners' | 'borders' | 'gradient' | 'overlay' | 'shadows' | 'filters' | 'blend' | 'type'
export type LayerMergeKey = `shadows:${number}:${keyof ShadowLayer}` | `gradientStops:${number}:${'color' | 'position'}`

// 不删除暂时停用的参数，切回原模式可继续编辑；取样和粘贴只处理当前可见的效果。
export function activeAppearance(key: keyof NodeStyle, style: NodeStyle) {
  switch (key) {
    case 'overlayType':
    case 'overlayOpacity':
      return !!style.overlayColor
    case 'overlayAngle':
      return !!style.overlayColor && (!style.overlayType || style.overlayType === 'linear')
    case 'overlayEnd':
    case 'overlayEndOpacity':
      return !!style.overlayColor && style.overlayType !== 'solid' && (key === 'overlayEnd' || !!style.overlayEnd)
    case 'overlayX':
    case 'overlayY':
      return !!style.overlayColor && (style.overlayType === 'radial' || style.overlayType === 'mesh')
    case 'overlayEndX':
    case 'overlayEndY':
      return !!style.overlayColor && !!style.overlayEnd && style.overlayType === 'mesh'
    case 'gradientType':
    case 'gradientStart':
    case 'gradientStops':
    case 'gradientOpacity':
    case 'gradientMiddle':
      return !!style.gradientEnd
    case 'backgroundBlendMode':
      return !!style.gradientEnd || !!style.backgroundImage || !!style.overlayColor
    case 'gradientAngle':
      return !!style.gradientEnd && style.gradientType !== 'radial'
    case 'gradientStop':
      return !!style.gradientEnd && !!style.gradientMiddle
    case 'gradientX':
    case 'gradientY':
      return !!style.gradientEnd && style.gradientType === 'radial'
    case 'maskAngle':
      return style.mask === 'linear'
    case 'maskStart':
      return style.mask === 'linear' || style.mask === 'radial'
    default:
      return true
  }
}

export function validChoice<K extends AppearanceChoice>(key: K, value: unknown): value is NonNullable<NodeStyle[K]> {
  return appearanceChoices[key].options.some((option) => option.value === value)
}

export function inRange(spec: { min: number; max: number }, value: unknown): value is number {
  return typeof value === 'number' && value >= spec.min && value <= spec.max
}

export const shadowFields = ['x', 'y', 'blur', 'spread', 'color', 'opacity', 'inset'] as const
export function validLayer(layer: Partial<Record<keyof ShadowLayer, unknown>>) {
  return layer && inRange(shadowNumbers.x, layer.x) && inRange(shadowNumbers.y, layer.y) &&
    inRange(shadowNumbers.blur, layer.blur) && inRange(shadowNumbers.spread, layer.spread) &&
    inRange(shadowNumbers.opacity, layer.opacity) && typeof layer.inset === 'boolean' && isHexColor(layer.color)
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

export function sameShadows(a?: ShadowLayer[], b?: ShadowLayer[]) {
  if (a === b) return true
  return !!a && !!b && a.length === b.length && a.every((layer, i) =>
    shadowFields.every((key) => layer[key] === b[i][key]),
  )
}

export function copyStyle(style: NodeStyle): NodeStyle {
  const copy = { ...style }
  if (style.shapePoints) copy.shapePoints = [...style.shapePoints]
  if (style.shadows) copy.shadows = style.shadows.map((layer) => ({ ...layer }))
  if (style.gradientStops) copy.gradientStops = style.gradientStops.map((stop) => ({ ...stop }))
  return copy
}
