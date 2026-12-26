import { normalizeColor, ranges, shadowOptions } from './inspector'
import { variantFields, type ComponentVariant, type DesignNode } from './model'

export const variantLimit = 8
export const variantNameLimit = 32
export type VariantStyle = ComponentVariant['style']
export type VariantField = keyof VariantStyle

export const variantLabels = {
  background: '背景色',
  color: '文字色',
  borderColor: '边框色',
  borderWidth: '边框宽度',
  radius: '圆角',
  opacity: '不透明度',
  shadow: '阴影',
  fontSize: '字号',
} satisfies Record<VariantField, string>

export function variantConflicts(base: VariantStyle, overlay: VariantStyle) {
  return variantFields.filter((key) =>
    base[key] !== undefined && overlay[key] !== undefined && base[key] !== overlay[key],
  )
}

export function combineVariants(base: VariantStyle, overlay: VariantStyle, keepBase: VariantField[]) {
  const result = { ...base, ...overlay }
  for (const key of variantConflicts(base, overlay)) {
    if (keepBase.includes(key)) Object.assign(result, { [key]: base[key] })
  }
  return result
}

export function variantValue(key: VariantField, style: VariantStyle) {
  const value = style[key]
  if (key === 'shadow') return shadowOptions.find((option) => option.value === value)?.label
  return typeof value === 'number' ? value + (key === 'opacity' ? '%' : 'px') : value
}

export function variantMasks(node: DesignNode, style: VariantStyle) {
  return variantFields.flatMap((key) => {
    if (style[key] === undefined) return []
    if (node.style[key] !== undefined || node.tokenRefs?.some((ref) => ref.field === key)) return [variantLabels[key]]
    const devices = []
    if (node.tablet?.[key] !== undefined) devices.push('平板')
    if (node.mobile?.[key] !== undefined) devices.push('手机')
    return devices.length ? [variantLabels[key] + '（' + devices.join('、') + '）'] : []
  })
}

// 跟随源时可恢复所有变体白名单字段，不触及布局、内容或令牌底值。
export function variantInheritance(node: DesignNode, style?: VariantStyle) {
  const protectedFields = new Set<string>(node.tokenRefs?.map(ref => ref.field))
  const tokens: string[] = []
  const rows = []
  const labels = { style: '通用', tablet: '平板', mobile: '手机' }
  for (const key of variantFields) {
    if (style && style[key] === undefined) continue
    if (protectedFields.has(key)) {
      tokens.push(variantLabels[key])
      continue
    }
    for (const scope of ['style', 'tablet', 'mobile'] as const) {
      const local = node[scope]
      if (local?.[key] === undefined) continue
      rows.push({
        key: scope + ':' + key,
        label: labels[scope] + ' · ' + variantLabels[key],
        value: variantValue(key, local),
      })
    }
  }
  return { rows, tokens }
}

export function variantNameError(value: string, items: ComponentVariant[], editingId?: string) {
  const name = value.trim()
  if (!name) return '请输入变体名称'
  if ([...name].length > variantNameLimit) return '名称不能超过 ' + variantNameLimit + ' 个字符'
  if (items.some((item) => item.id !== editingId && item.name.trim() === name)) return '该变体名称已存在'
  return ''
}

function validValue(field: VariantField, value: unknown) {
  if (field === 'background' || field === 'color' || field === 'borderColor')
    return typeof value === 'string' && !!normalizeColor(value)
  if (field === 'shadow') return shadowOptions.some((option) => option.value === value)
  // 检查器的步长控制微调，不代表引擎禁止小数。只有边框宽度要求整数。
  const { min, max } = ranges[field]
  return (
    typeof value === 'number' &&
    value >= min &&
    value <= max &&
    (field !== 'borderWidth' || Number.isInteger(value))
  )
}

export function variantStyleError(style: VariantStyle) {
  const fields = Object.keys(style) as VariantField[]
  if (!fields.length) return '请至少设置一项外观'
  for (const field of fields) {
    if (!variantFields.includes(field)) return '包含不支持的外观属性'
    if (!validValue(field, style[field])) return variantLabels[field] + '无效'
  }
  return ''
}
