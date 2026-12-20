import { appearanceChoices, appearanceNumbers, type AppearanceChoice, type AppearanceNumber } from './appearance'
import { edges, lineNames } from './borders'
import { fontOptions, hoverOptions, isNumericField, positionOptions, ranges, selfOptions, shadowOptions } from './inspector'
import { builtinNames } from './reusableCatalog'
import type { DesignDoc, NodeStyle } from './model'

const options = new Map<string, string>([
  ...Object.entries(lineNames),
  ...[fontOptions, hoverOptions, positionOptions, selfOptions, shadowOptions].flat()
    .map(({ value, label }) => [value, label] as const),
  ['none', '无'], ['auto', '自动'], ['percent', '百分比'], ['fixed', '固定'], ['hug', '适应内容'],
  ['fill', '填充'], ['row', '横向'], ['column', '纵向'], ['space-between', '两端对齐'],
  ['left', '居左'], ['right', '居右'], ['cover', '覆盖'], ['contain', '完整显示'], ['circle', '圆形'],
  ['ellipse', '椭圆'], ['rounded', '圆角'], ['diamond', '菱形'], ['polygon', '多边形'],
  ['top-left', '左上'], ['top', '上方'], ['top-right', '右上'], ['bottom-left', '左下'],
  ['bottom', '下方'], ['bottom-right', '右下'], ['normal', '普通'], ['toggle', '点按切换'],
  ['selected', '选中'], ['disabled', '禁用'],
])

function unit(field: keyof NodeStyle) {
  if (isNumericField(field)) return ranges[field].unit
  if (Object.hasOwn(appearanceNumbers, field)) return appearanceNumbers[field as AppearanceNumber].unit
  if (edges.some(({ width }) => field === width) ||
    ['widthPx', 'heightPx', 'freeX', 'freeY', 'stickyTop', 'marginTop', 'marginLeft', 'marginBottom', 'marginRight'].includes(field))
    return 'px'
  if (['originX', 'originY', 'imageFocusX', 'imageFocusY', 'imageZoom', 'shapeRadius'].includes(field)) return '%'
  return field === 'rotation' ? '°' : ''
}

export function linkValue(field: keyof NodeStyle, value: NodeStyle[keyof NodeStyle], media?: DesignDoc['media']) {
  if (value === undefined) return '未设置'
  if (value === '') return field === 'gradientStart' ? '跟随底色' : '无'
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  if (typeof value === 'number') return value + unit(field)
  if (Array.isArray(value)) return value.map((item) => {
    if (typeof item === 'number') return item + '%'
    if ('position' in item) return item.color + ' ' + item.position + '%'
    return [item.inset ? '内' : '外', item.x, item.y, item.blur, item.spread, item.color, item.opacity + '%'].join(' ')
  }).join('；') || '无'
  if (field === 'backgroundImage') return media?.find((item) => item.id === value)?.name ?? builtinNames[value] ?? value
  if (field === 'imageFit' && value === 'fill') return '拉伸'
  if (Object.hasOwn(appearanceChoices, field))
    return appearanceChoices[field as AppearanceChoice].options.find((item) => item.value === value)?.label ?? value
  return options.get(value) ?? value
}
