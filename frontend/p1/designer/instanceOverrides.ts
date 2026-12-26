import { resolveInstance } from './instances'
import { edges, lineNames } from './borders'
import {
  fontOptions, hoverOptions, isNumericField, positionOptions, ranges, replaceField, selfOptions, shadowOptions,
} from './inspector'
import { builtinNames, componentTitle } from './reusableCatalog'
import { variantLabels } from './variant'
import type { DesignDoc, DesignNode, NodePatch, NodeStyle } from './model'

const scopes = { style: '桌面', tablet: '平板', mobile: '手机' }
type Scope = keyof typeof scopes
type Field = keyof NodeStyle
const fields: Partial<Record<Field, string>> = {
  imageFit: '图片适配', imageFocusX: '焦点 X', imageFocusY: '焦点 Y', imageZoom: '图片缩放',
  shapeMask: '形状蒙版', shapeRadius: '蒙版圆角', shapePoints: '多边形顶点',
  rotation: '旋转角度', originX: '旋转中心 X', originY: '旋转中心 Y',
  lockAspect: '锁定宽高比', resizeAnchor: '缩放锚点', aspectRatio: '宽高比',
  ...variantLabels,
  direction: '排列方向', align: '交叉轴对齐', justify: '主轴对齐', gap: '间距', padding: '内边距',
  weight: '字重', textAlign: '文字对齐', backgroundImage: '背景图', minHeight: '最小高度', width: '宽度',
  widthMode: '宽度模式', heightMode: '高度模式', widthPx: '固定宽度', heightPx: '固定高度',
  marginTop: '上外边距', marginRight: '右外边距', marginBottom: '下外边距', marginLeft: '左外边距',
  columns: '列数', freeLayout: '自由布局', freeX: '自由横坐标', freeY: '自由纵坐标',
  columnSpan: '跨列', rowSpan: '跨行', position: '定位', stickyTop: '吸顶距离', x: '横坐标', y: '纵坐标',
  lineHeight: '行高', fontFamily: '字体', gradientEnd: '渐变终点色', gradientAngle: '渐变角度',
  blur: '背景模糊', hover: '悬停效果', wrap: '换行', rowGap: '行间距', columnGap: '列间距',
  paddingTop: '上内距', paddingRight: '右内距', paddingBottom: '下内距', paddingLeft: '左内距',
  maxWidth: '最大宽度', grow: '伸展占比', self: '自身对齐', zIndex: '叠放层级',
  buttonMode: '按钮模式', hoverBackground: '悬停背景', hoverColor: '悬停文字色',
  selectedBackground: '选中背景', selectedColor: '选中文字色', disabledBackground: '禁用背景',
  disabledColor: '禁用文字色', radiusTopLeft: '左上圆角', radiusTopRight: '右上圆角',
  radiusBottomLeft: '左下圆角', radiusBottomRight: '右下圆角', shadows: '多层阴影',
  gradientType: '渐变类型', gradientMiddle: '渐变中间色', gradientStop: '渐变色标',
  gradientStart: '渐变起色', gradientStops: '附加色标', gradientOpacity: '渐变不透明度', backgroundBlendMode: '背景混合模式',
  overlayColor: '叠加色', overlayAngle: '叠加角度', overlayOpacity: '叠加强度', overlayType: '叠加方式',
  overlayEnd: '叠加终色', overlayEndOpacity: '终色强度', overlayX: '叠加中心 X', overlayY: '叠加中心 Y',
  overlayEndX: '终色中心 X', overlayEndY: '终色中心 Y',
  gradientX: '渐变中心 X', gradientY: '渐变中心 Y', mask: '蒙版', maskAngle: '蒙版角度',
  maskStart: '蒙版起点', filterBlur: '模糊', brightness: '亮度', contrast: '对比度',
  hueRotate: '色相旋转', sepia: '复古色调', invert: '反相',
  saturation: '饱和度', grayscale: '灰度', blendMode: '混合模式', letterSpacing: '字距',
  wordSpacing: '词距', fontStyle: '字形', textDecoration: '文字装饰', textTransform: '大小写',
}

const choices = new Map<string, string>([
  ['cover', '覆盖'], ['contain', '完整显示'], ['circle', '圆形'], ['ellipse', '椭圆'],
  ['rounded', '圆角矩形'], ['diamond', '菱形'], ['polygon', '多边形'],
  ...Object.entries(lineNames),
  ...[...fontOptions, ...hoverOptions, ...positionOptions, ...selfOptions, ...shadowOptions]
    .map(({ value, label }) => [value, label] as const),
  ['none', '无'], ['auto', '自动'], ['normal', '普通'], ['percent', '百分比'], ['fixed', '固定像素'],
  ['hug', '适应内容'], ['fill', '填充'], ['row', '横向'], ['column', '纵向'], ['space-between', '两端对齐'],
  ['left', '居左'], ['right', '居右'], ['linear', '线性'], ['radial', '径向'], ['sticky', '吸顶'],
  ['mesh', '双点自由渐变'],
  ['top-left', '左上'], ['top', '上方'], ['top-right', '右上'], ['bottom-left', '左下'], ['bottom', '下方'], ['bottom-right', '右下'],
  ['toggle', '点按切换'], ['selected', '选中'], ['disabled', '禁用'], ['italic', '斜体'],
  ['underline', '下划线'], ['line-through', '删除线'], ['uppercase', '大写'], ['lowercase', '小写'],
  ['capitalize', '首字母大写'], ['multiply', '正片叠底'], ['screen', '滤色'], ['overlay', '叠加'],
  ['darken', '变暗'], ['lighten', '变亮'], ['soft-light', '柔光'], ['difference', '差值'],
])

export function styleFieldName(field: Field) {
  for (const edge of edges) {
    if (field === edge.width) return edge.name + '宽度'
    if (field === edge.color) return edge.name + '色'
    if (field === edge.line) return edge.name + '线型'
  }
  return fields[field] ?? field.replace(/^track(\d)$/, '第 $1 列比例')
}

export function overrideCount(node: DesignNode) {
  return Number(!!node.variantId) + Number(!!node.customText) + (node.textOverrides?.length ?? 0)
    + (node.propValues?.length ?? 0) + (node.tokenRefs?.length ?? 0)
    + Object.keys(node.style).length + Object.keys(node.tablet ?? {}).length + Object.keys(node.mobile ?? {}).length
}

export interface OverrideRow {
  key: string
  label: string
  current: string
  restored: string
  targetId: string
  reset: () => NodePatch
}

function valueLabel(value: string | boolean) {
  if (typeof value === 'boolean') return value ? '显示' : '隐藏'
  return value || '空文案'
}

export function instanceOverrides(doc: DesignDoc, source: DesignNode, node: DesignNode) {
  const rows: OverrideRow[] = []
  const targets = new Map<string, DesignNode>()
  function visit(layer: DesignNode) {
    targets.set(layer.id, layer)
    layer.children.forEach(visit)
  }
  visit(source)
  const fieldsByTarget = new Map(source.componentProps?.map((field) => [field.targetId, field.name]))
  function textLabel(id: string, fallback: string) {
    const name = fieldsByTarget.get(id)
    return name ? '属性 · ' + name + '（旧文案）' : fallback
  }
  if (node.variantId) rows.push({
    key: 'variant', label: '外观变体', targetId: source.id,
    current: source.variants?.find((v) => v.id === node.variantId)?.name ?? '已失效',
    restored: '跟随源组件', reset: () => ({ variantId: '' }),
  })
  if (node.customText) rows.push({
    key: 'root', label: textLabel(source.id, '根文案'), targetId: source.id,
    current: node.customText, restored: valueLabel(source.text), reset: () => ({ customText: '' }),
  })
  for (const { id, text } of node.textOverrides ?? []) {
    const target = targets.get(id)
    if (!target) continue
    rows.push({
      key: 'child:' + id, label: textLabel(id, '子层 · ' + componentTitle(target)), targetId: id,
      current: text, restored: valueLabel(target.text),
      reset: () => ({ textOverrides: node.textOverrides!.filter((item) => item.id !== id) }),
    })
  }
  for (const { id, value } of node.propValues ?? []) {
    const field = source.componentProps?.find((item) => item.id === id)
    const target = field && targets.get(field.targetId)
    if (!target || !field) continue
    rows.push({
      key: 'prop:' + id, label: '属性 · ' + field.name, targetId: target.id, current: valueLabel(value),
      restored: valueLabel(field.kind === 'visible' ? !target.hidden : target.text),
      reset: () => ({ propValues: node.propValues!.filter((item) => item.id !== id) }),
    })
  }

  function describe(field: Field, value: NodeStyle[Field]) {
    if (value === undefined) return '默认'
    if (field === 'gradientStart' && value === '') return '跟随背景色'
    if (field === 'gradientOpacity') return value + '%'
    if (value === '') return '无'
    if (field === 'rotation' || field === 'hueRotate') return value + '°'
    if (field === 'sepia' || field === 'invert' || field === 'brightness' || field === 'contrast') return value + '%'
    if (edges.some(({ width }) => width === field)) return value + 'px'
    if (field === 'originX' || field === 'originY') return value + '%'
    if (typeof value === 'boolean') return value ? '开启' : '关闭'
    if (field === 'imageFit' && value === 'fill') return '拉伸'
    if (field === 'imageZoom' || field === 'imageFocusX' || field === 'imageFocusY' || field === 'shapeRadius') return value + '%'
    if (Array.isArray(value)) return value.map((s) => typeof s === 'number' ? s + '%' :
      'position' in s ? s.color + ' ' + s.position + '%' :
      [s.inset ? '内' : '外', s.x, s.y, s.blur, s.spread, s.color, s.opacity + '%'].join(' '),
    ).join('；') || '无'
    if (typeof value === 'string') {
      if (field === 'backgroundImage') return doc.media?.find((item) => item.id === value)?.name ?? builtinNames[value] ?? value
      return choices.get(value) ?? value
    }
    return String(value) + (isNumericField(field) ? ranges[field].unit : '')
  }
  function desktop(layer: DesignNode, field: Field) {
    const ref = layer.tokenRefs?.find((item) => item.field === field)
    const token = ref && doc.styleTokens?.find((item) => item.id === ref.tokenId)
    return token ? token.name + ' · ' + describe(field, token.value) : describe(field, layer.style[field])
  }
  // 复用画布的覆盖优先级。各属性独立继承；只投影根节点，避免逐字段展开整棵源树。
  const root = { ...source, children: [] }
  const base = resolveInstance({ ...node, style: {}, tokenRefs: [] }, root)
  const local = resolveInstance({ ...node, tablet: {}, mobile: {} }, root)
  for (const { field } of node.tokenRefs ?? []) {
    rows.push({
      key: 'token:' + field, label: '令牌 · ' + fields[field], targetId: source.id,
      current: desktop(local, field),
      restored: node.style[field] === undefined ? desktop(base, field) : describe(field, node.style[field]),
      reset: () => ({ tokenRefs: node.tokenRefs!.filter((item) => item.field !== field) }),
    })
  }
  for (const scope of Object.keys(scopes) as Scope[]) {
    const style = node[scope]
    if (!style) continue
    for (const field of Object.keys(style) as Field[]) {
      const name = styleFieldName(field)
      const masked = scope === 'style' && node.tokenRefs?.some((ref) => ref.field === field)
      const restored = scope === 'style' ? desktop(base, field)
        : local[scope]?.[field] !== undefined ? describe(field, local[scope]?.[field]) : desktop(local, field)
      rows.push({
        key: scope + ':' + field, label: scopes[scope] + ' · ' + name + (masked ? '（令牌下的底值）' : ''),
        current: describe(field, style[field]), restored, targetId: source.id,
        reset: () => ({ [scope]: replaceField(style, field, undefined) }),
      })
    }
  }
  return rows
}
