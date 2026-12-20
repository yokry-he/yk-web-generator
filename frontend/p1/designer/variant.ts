import { normalizeColor, ranges, shadowOptions } from './inspector'
import { variantFields, type ComponentVariant } from './model'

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
