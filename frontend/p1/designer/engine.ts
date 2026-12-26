import {
  appearanceNumbers, copyStyle, inRange, isHexColor as color, maxShadows, sameShadows,
  shadowFields, validChoice, validLayer, type AppearanceChoice, type AppearanceNumber,
} from './appearance'
import { sameGradientStops, validGradientStops } from './gradientLayers'
import { bindingCounts } from './bindings'
import { validShapePoints } from './shape'
import { breakpointError, sameBreakpoints } from './responsive'
import { validateCollections } from './collections'
import { defaults as presentationDefaults, easings, layouts, locales, motions, samePresentation, type Presentation } from './presentation'
import { validLine } from './borders'
import { expansionError, sameRecords, sameThemes, themeLimit, tokenKinds, validToken, pageNodeLimit, projectNodeLimit } from './designSystem'
import { canOverrideText, resolveInstance, sourcesFor } from './instances'
import { maxMediaCount, validMedia } from './media'
import {
  clipLimit, copyMotion, motionEasings, motionEffects, motionRanges, motionTriggers, sameMotion, stateEffects, validCurve,
} from './motion'
import { gridTrackKeys, resizeAnchors, textRunFields, variantFields, type ComponentVariant, type TextRun } from './model'
import { fonts, maxTextRuns, orderedTextBoundary, sameRuns, supportsRichText } from './richText'
import type {
  Command,
  DesignDoc,
  DesignNode,
  DesignPage,
  Destination,
  FlowStep,
  FormConfig,
  InstanceText,
  MediaItem,
  NodeKind,
  NodePatch,
  NodeStyle,
  StyleToken,
  StyleTheme,
  TokenRef,
  Variable,
  WidgetConfig,
} from './model'

const defaults: Record<Exclude<NodeKind, 'instance'>, { text: string; style: NodeStyle }> = {
  section: { text: '内容区块', style: { direction: 'column', padding: 24, gap: 16 } },
  heading: { text: '新的标题', style: { fontSize: 32, weight: 700 } },
  text: { text: '在这里写下你的故事。', style: { fontSize: 16 } },
  image: { text: '森林风景', style: { width: 100, radius: 8 } },
  button: { text: '了解更多', style: { background: '#335cec', color: '#ffffff', padding: 12, radius: 6 } },
  form: { text: '联系我们', style: { gap: 16 } },
  booking: { text: '预约日历', style: {} },
  divider: { text: '分隔线', style: {} },
  widget: { text: '选项卡', style: {} },
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function isKind(kind: unknown): kind is NodeKind {
  return kind === 'instance' || (typeof kind === 'string' && Object.hasOwn(defaults, kind))
}

export function makeNode(kind: NodeKind): DesignNode {
  check(kind !== 'instance', '请从项目组件库选择实例来源')
  check(isKind(kind), '不支持的节点类型')
  const { text, style } = defaults[kind]
  const node: DesignNode = { id: crypto.randomUUID(), kind, text, style: { ...style }, children: [] }
  if (kind === 'image') node.asset = 'forest'
  if (kind === 'button') node.href = '#'
  if (kind === 'widget') {
    node.widget = {
      kind: 'tabs',
      items: [
        { label: '简介', value: '在这里介绍项目。' },
        { label: '详情', value: '在这里补充更多信息。' },
      ],
    }
  }
  if (kind === 'form') {
    node.form = {
      fields: [
        { id: crypto.randomUUID(), label: '姓名', kind: 'text', required: true },
        { id: crypto.randomUUID(), label: '邮箱', kind: 'email', required: true },
        { id: crypto.randomUUID(), label: '留言', kind: 'textarea', required: true },
      ],
      submit: '提交留言',
      success: '感谢你的留言！',
    }
  }
  return node
}

// 文档和命令均可来自外部 JSON；不能只依赖 TypeScript 的字段约束。
function record(value: unknown, fields: readonly string[]): asserts value is Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), '需要有效的对象')
  const proto = Object.getPrototypeOf(value)
  check(proto === Object.prototype || proto === null, '对象原型无效')
  // 校验与对象展开必须读取同一组数据，拒绝隐藏字段和取值时可能变化的访问器。
  for (const key of Reflect.ownKeys(value)) {
    check(typeof key === 'string' && fields.includes(key), '包含未支持的字段')
    const property = Object.getOwnPropertyDescriptor(value, key)
    check(property?.enumerable && 'value' in property, '字段必须是可枚举的数据属性')
  }
}

const uploadId = /^upload-[a-f0-9-]{36}$/

function validateMedia(value: unknown): asserts value is MediaItem[] {
  check(Array.isArray(value) && value.length <= maxMediaCount, '项目最多包含 24 个上传素材')
  for (const item of value) record(item, ['id', 'name', 'src', 'favorite'])
  check(validMedia(value), '上传素材信息无效或超出容量限制')
}

// 剪贴板和批次尚未装配完整时只检查格式；空素材表则表示所有上传引用都无效。
type ReferenceScope = readonly MediaItem[] | 'deferred'

function isAsset(value: unknown, scope: ReferenceScope): boolean {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(value) || value in Object.prototype) return false
  if (!/^upload-/i.test(value)) return true
  return uploadId.test(value) && (scope === 'deferred' || scope.some(({ id }) => id === value))
}

export function isHref(value: unknown): boolean {
  if (value === '' || value === '#') return true
  // URL 会自动修正反斜杠、换行和缺失的主机，先检查原始字符串。
  if (typeof value !== 'string' || /[\s\x00-\x1f\x7f-\x9f<>"'\\]|%0[ad]/i.test(value)) return false
  if (value.startsWith('#')) return /^#[\p{L}\p{N}_.~-]+$/u.test(value)
  if (value.startsWith('/')) return !value.startsWith('//')
  if (/^mailto:/i.test(value)) {
    return /^mailto:[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?:\?[^#]*)?$/i.test(value)
  }
  const host = /^https:\/\/([^/?#]+)/i.exec(value)?.[1]
  if (!host || host.includes('@')) return false
  try {
    return !!new URL(value).hostname
  } catch {
    return false
  }
}

const range = (min: number, max: number) => (value: unknown) =>
  typeof value === 'number' && value >= min && value <= max
const integer = (max: number, min = 0) => (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
const oneOf =
  (...allowed: unknown[]) =>
  (value: unknown) =>
    allowed.includes(value)
function validShadows(value: unknown) {
  if (!Array.isArray(value) || value.length > maxShadows || Object.getPrototypeOf(value) !== Array.prototype) return false
  // 不允许稀疏数组、额外属性或访问器在校验与复制之间切换图层。
  if (Reflect.ownKeys(value).length !== value.length + 1) return false
  for (let i = 0; i < value.length; i++) {
    const slot = Object.getOwnPropertyDescriptor(value, i)
    if (!slot?.enumerable || !('value' in slot)) return false
    const layer: unknown = slot.value
    record(layer, shadowFields)
    if (Object.keys(layer).length !== shadowFields.length || !validLayer(layer)) return false
  }
  return true
}
const appearanceNumber = (key: AppearanceNumber) => (value: unknown) => inRange(appearanceNumbers[key], value)
const appearanceChoice = (key: AppearanceChoice) => (value: unknown) => validChoice(key, value)
const styleRules: Record<keyof NodeStyle, (value: unknown, scope: ReferenceScope) => boolean> = {
  imageFit: oneOf('cover', 'contain', 'fill'),
  imageFocusX: range(0, 100),
  imageFocusY: range(0, 100),
  imageZoom: range(100, 400),
  shapeMask: oneOf('none', 'circle', 'ellipse', 'rounded', 'diamond', 'polygon'),
  shapeRadius: range(0, 50),
  shapePoints: validShapePoints,
  rotation: range(-360, 360),
  originX: range(0, 100),
  originY: range(0, 100),
  aspectRatio: (value) => value === 0 || range(0.01, 100)(value),
  lockAspect: (value) => typeof value === 'boolean',
  resizeAnchor: oneOf('auto', ...resizeAnchors),
  direction: oneOf('row', 'column'),
  align: oneOf('start', 'center', 'end', 'stretch'),
  justify: oneOf('start', 'center', 'end', 'space-between'),
  gap: range(0, 200),
  padding: range(0, 200),
  radius: range(0, 200),
  radiusTopLeft: appearanceNumber('radiusTopLeft'),
  radiusTopRight: appearanceNumber('radiusTopRight'),
  radiusBottomLeft: appearanceNumber('radiusBottomLeft'),
  radiusBottomRight: appearanceNumber('radiusBottomRight'),
  shadows: validShadows,
  gradientType: appearanceChoice('gradientType'),
  gradientStart: (value) => value === '' || color(value),
  gradientStops: validGradientStops,
  gradientOpacity: appearanceNumber('gradientOpacity'),
  overlayColor: (value) => value === '' || color(value),
  overlayEnd: (value) => value === '' || color(value),
  overlayEndOpacity: appearanceNumber('overlayEndOpacity'),
  overlayX: appearanceNumber('overlayX'),
  overlayEndX: appearanceNumber('overlayEndX'),
  overlayEndY: appearanceNumber('overlayEndY'),
  overlayY: appearanceNumber('overlayY'),
  overlayType: appearanceChoice('overlayType'),
  overlayOpacity: appearanceNumber('overlayOpacity'),
  overlayAngle: appearanceNumber('overlayAngle'),
  backgroundBlendMode: appearanceChoice('backgroundBlendMode'),
  gradientMiddle: (value) => value === '' || color(value),
  gradientStop: appearanceNumber('gradientStop'),
  gradientX: appearanceNumber('gradientX'),
  gradientY: appearanceNumber('gradientY'),
  mask: appearanceChoice('mask'),
  maskAngle: appearanceNumber('maskAngle'),
  maskStart: appearanceNumber('maskStart'),
  blendMode: appearanceChoice('blendMode'),
  filterBlur: appearanceNumber('filterBlur'),
  brightness: appearanceNumber('brightness'),
  contrast: appearanceNumber('contrast'),
  saturation: appearanceNumber('saturation'),
  grayscale: appearanceNumber('grayscale'),
  hueRotate: appearanceNumber('hueRotate'),
  sepia: appearanceNumber('sepia'),
  invert: appearanceNumber('invert'),
  letterSpacing: appearanceNumber('letterSpacing'),
  wordSpacing: appearanceNumber('wordSpacing'),
  fontStyle: appearanceChoice('fontStyle'),
  textDecoration: appearanceChoice('textDecoration'),
  textTransform: appearanceChoice('textTransform'),
  fontSize: range(10, 128),
  weight: oneOf(400, 500, 600, 700),
  textAlign: oneOf('left', 'center', 'right'),
  color,
  background: color,
  backgroundImage: isAsset,
  minHeight: range(0, 1600),
  width: range(1, 100),
  widthMode: oneOf('percent', 'fixed', 'hug', 'fill'),
  heightMode: oneOf('auto', 'fixed', 'hug', 'fill'),
  widthPx: range(1, 3200),
  heightPx: range(1, 3200),
  marginTop: integer(320),
  marginRight: integer(320),
  marginBottom: integer(320),
  marginLeft: integer(320),
  columns: integer(6),
  track1: integer(100, 1),
  track2: integer(100, 1),
  track3: integer(100, 1),
  track4: integer(100, 1),
  track5: integer(100, 1),
  track6: integer(100, 1),
  freeLayout: (value) => typeof value === 'boolean',
  freeX: range(0, 3200),
  freeY: range(0, 3200),
  columnSpan: integer(6, 1),
  rowSpan: integer(12, 1),
  borderWidth: integer(12),
  borderColor: color,
  borderTopWidth: integer(12),
  borderRightWidth: integer(12),
  borderBottomWidth: integer(12),
  borderLeftWidth: integer(12),
  borderTopColor: color,
  borderRightColor: color,
  borderBottomColor: color,
  borderLeftColor: color,
  borderTopStyle: validLine,
  borderRightStyle: validLine,
  borderBottomStyle: validLine,
  borderLeftStyle: validLine,
  shadow: oneOf('none', 'sm', 'md'),
  position: oneOf('flow', 'absolute', 'sticky'),
  stickyTop: integer(320),
  x: range(0, 100),
  y: range(0, 3200),
  opacity: range(0, 100),
  lineHeight: range(1, 3),
  fontFamily: oneOf(...Object.keys(fonts)),
  gradientEnd: (value) => value === '' || color(value),
  gradientAngle: range(0, 360),
  blur: range(0, 32),
  hover: oneOf('none', 'lift', 'grow', 'dim'),
  wrap: (value) => typeof value === 'boolean',
  rowGap: integer(120),
  columnGap: integer(120),
  paddingTop: integer(160),
  paddingRight: integer(160),
  paddingBottom: integer(160),
  paddingLeft: integer(160),
  maxWidth: integer(2560),
  grow: integer(10),
  self: oneOf('auto', 'start', 'center', 'end', 'stretch'),
  zIndex: integer(99),
  buttonMode: oneOf('normal', 'toggle', 'selected', 'disabled'),
  hoverBackground: color,
  hoverColor: color,
  selectedBackground: color,
  selectedColor: color,
  disabledBackground: color,
  disabledColor: color,
}
const styleFields = Object.keys(styleRules) as (keyof NodeStyle)[]

function validateStyle(value: unknown, scope: ReferenceScope): asserts value is NodeStyle {
  record(value, styleFields)
  for (const key of Object.keys(value) as (keyof NodeStyle)[]) {
    check(styleRules[key](value[key], scope), '样式值无效：' + key)
  }
}

// 一个 Unicode 码点最多占两个 UTF-16 单元，过长的输入无需展开。
function withinLimit(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' && (value.length <= max || (value.length <= max * 2 && [...value].length <= max))
  )
}

export function validateVariables(value: unknown): asserts value is Variable[] {
  check(Array.isArray(value), '变量列表无效')
  check(value.length <= 40, '项目最多包含 40 个变量')
  const keys = new Set<string>()
  for (const variable of value) {
    record(variable, ['key', 'value'])
    const { key } = variable
    check(
      typeof key === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key),
      '变量名须以英文字母开头，只能包含英文字母、数字和下划线，最多 32 个字符',
    )
    check(!keys.has(key), '变量名不能重复')
    keys.add(key)
    check(withinLimit(variable.value, 500), '变量值应为不超过 500 个字符的文本')
  }
}

const fieldKind = oneOf('text', 'email', 'textarea')
function validateForm(form: unknown): asserts form is FormConfig {
  record(form, ['fields', 'submit', 'success', 'records'])
  const { fields, submit, success, records } = form
  if (records !== undefined) {
    record(records, ['name', 'access', 'workflow'])
    check(
      withinLimit(records.name, 40) && records.name.trim() && !/\p{Cc}/u.test(records.name),
      '记录集名称应为 1 至 40 个字符',
    )
    check(records.access === 'staff' || records.access === 'owner', '记录读取权限无效')
    check(records.workflow === 'receipt' || records.workflow === 'review', '记录处理流程无效')
  }
  check(Array.isArray(fields) && fields.length >= 1 && fields.length <= 8, '表单应包含 1 至 8 个字段')
  check(withinLimit(submit, 20) && submit.trim(), '提交按钮文案应为 1 至 20 个字符')
  check(withinLimit(success, 200) && success.trim(), '提交成功提示应为 1 至 200 个字符')
  const ids = new Set<string>()
  for (const field of fields) {
    record(field, ['id', 'label', 'kind', 'required'])
    const { id, label } = field
    check(typeof id === 'string' && id.trim() && !ids.has(id), '表单字段标识不能为空或重复')
    ids.add(id)
    check(withinLimit(label, 40) && label.trim(), '表单字段名称应为 1 至 40 个字符')
    check(fieldKind(field.kind) && typeof field.required === 'boolean', '表单字段类型或必填设置无效')
  }
}

const widgetKind = oneOf('tabs', 'accordion', 'carousel', 'chart', 'table')
function validateWidget(widget: unknown, scope: ReferenceScope): asserts widget is WidgetConfig {
  record(widget, ['kind', 'items', 'dataset'])
  const { kind, items, dataset } = widget
  check(widgetKind(kind), '组件类型无效')
  if (dataset !== undefined) {
    check(kind === 'table' || kind === 'chart', '只有表格和条形图能绑定数据集')
    record(dataset, ['label', 'value', 'pageSize', 'searchable', 'sortable', 'feed'])
    check(dataset.feed === undefined || (typeof dataset.feed === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(dataset.feed)),
      '公开数据源标识无效')
    for (const field of [dataset.label, dataset.value]) {
      check(withinLimit(field, 32) && field.trim() && !/\p{Cc}/u.test(field), '列名应为 1 至 32 个字符')
    }
    check(dataset.label !== dataset.value && integer(12, 1)(dataset.pageSize) &&
      typeof dataset.searchable === 'boolean' && typeof dataset.sortable === 'boolean', '数据集配置无效')
  }
  const limit = dataset ? 100 : 12
  check(Array.isArray(items) && items.length >= 1 && items.length <= limit, '组件应包含 1 至 ' + limit + ' 项')
  for (const item of items) {
    record(item, ['label', 'value', 'asset'])
    const { label, value, asset } = item
    check(withinLimit(label, 60) && label.trim(), '组件项名称应为 1 至 60 个字符')
    check(withinLimit(value, 500), '组件项内容应为不超过 500 个字符的文本')
    if (kind === 'chart') check(/^[0-9]{1,7}$/.test(value), '图表数值应为 1 至 7 位数字')
    if (asset !== undefined) check(isAsset(asset, scope), '组件素材键无效')
  }
}

const flowAction = oneOf('show', 'hide', 'toggle', 'scroll', 'navigate', 'notice', 'refresh')

function validateSteps(steps: unknown): asserts steps is FlowStep[] {
  check(Array.isArray(steps) && steps.length <= 8, '交互流程最多包含 8 步')
  for (const step of steps) {
    record(step, ['action', 'target', 'condition'])
    const { action, target, condition } = step
    check(flowAction(action), '交互动作无效')
    if (action === 'notice') check(withinLimit(target, 120) && target.trim(), '提示应为 1 至 120 个字符')
    else check(typeof target === 'string' && target.trim(), '交互目标不能为空')
    if (condition !== undefined) {
      record(condition, ['sectionId', 'state'])
      check(typeof condition.sectionId === 'string' && condition.sectionId.trim(), '条件区块不能为空')
      check(condition.state === 'visible' || condition.state === 'hidden', '条件区块状态无效')
    }
  }
}

function validateTextOverrides(value: unknown): asserts value is InstanceText[] {
  check(Array.isArray(value) && value.length <= 32, '每个实例最多覆盖 32 个子图层的文案')
  const ids = new Set<string>()
  for (const item of value) {
    record(item, ['id', 'text'])
    const { id, text } = item
    check(typeof id === 'string' && id.trim() && !ids.has(id), '覆盖文案的图层标识不能为空或重复')
    ids.add(id)
    check(withinLimit(text, 500) && text.trim(), '子图层文案应为 1 至 500 个字符')
  }
}

function register(id: unknown, ids: Set<string>): asserts id is string {
  check(typeof id === 'string' && id.trim(), '页面和节点标识不能为空')
  check(!ids.has(id), '页面和节点标识不能重复')
  ids.add(id)
}

function checkDefinition(row: Record<string, unknown>, ids: Set<string>, names: Set<string>) {
  const { id, name } = row
  check(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !ids.has(id), '令牌或属性标识无效或重复')
  check(withinLimit(name, 32) && name.trim() && !names.has(name.trim()), '名称应为 1 至 32 个字符且不可重复')
  ids.add(id)
  names.add(name.trim())
}

function validateTokens(value: unknown): asserts value is StyleToken[] {
  check(Array.isArray(value) && value.length <= 64, '项目最多包含 64 个样式令牌')
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const token of value) {
    record(token, ['id', 'name', 'kind', 'value'])
    checkDefinition(token, ids, names)
    check(validToken(token.kind, token.value), '样式令牌类型或取值无效')
  }
}

function validateThemes(value: unknown, tokens: StyleToken[] = []): asserts value is StyleTheme[] {
  check(Array.isArray(value) && value.length <= themeLimit, '项目最多包含 8 套主题')
  const kinds = new Map(tokens.map((item) => [item.id, item.kind]))
  const names = new Set<string>()
  for (const theme of value) {
    record(theme, ['name', 'values'])
    const { name, values } = theme
    check(withinLimit(name, 32) && name.trim() && !names.has(name.trim()), '主题名称应为 1 至 32 个字符且不可重复')
    names.add(name.trim())
    check(Array.isArray(values) && values.length > 0 && values.length <= tokens.length, '主题令牌数量无效')
    const ids = new Set<string>()
    for (const entry of values) {
      record(entry, ['tokenId', 'value'])
      const { tokenId, value } = entry
      check(typeof tokenId === 'string' && !ids.has(tokenId) && validToken(kinds.get(tokenId), value), '主题令牌缺失、重复或值无效')
      ids.add(tokenId)
    }
  }
}

function validateSystemFields(node: Record<string, unknown>) {
  if (node.tokenRefs !== undefined) {
    check(Array.isArray(node.tokenRefs) && node.tokenRefs.length <= Object.keys(tokenKinds).length, '样式令牌引用无效')
    const fields = new Set<string>()
    for (const ref of node.tokenRefs) {
      record(ref, ['field', 'tokenId'])
      const { field, tokenId } = ref
      check(typeof field === 'string' && Object.hasOwn(tokenKinds, field) && !fields.has(field), '令牌字段无效或重复')
      check(typeof tokenId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(tokenId), '令牌引用无效')
      fields.add(field)
    }
  }
  if (node.allowNested !== undefined)
    check(node.reusable && node.kind === 'section' && typeof node.allowNested === 'boolean', '只有源容器可开启嵌套')
  if (node.componentProps !== undefined) {
    check(node.reusable, '只有源组件可定义属性，请先移除组件属性')
    check(Array.isArray(node.componentProps) && node.componentProps.length <= 16, '每个组件最多定义 16 个属性')
    const ids = new Set<string>()
    const names = new Set<string>()
    const targets = new Set<string>()
    for (const prop of node.componentProps) {
      record(prop, ['id', 'name', 'kind', 'targetId'])
      checkDefinition(prop, ids, names)
      const { targetId, kind } = prop
      check(kind === 'text' || kind === 'visible', '组件属性类型无效')
      check(typeof targetId === 'string' && targetId.trim() && !targets.has(targetId), '属性目标无效或重复')
      targets.add(targetId)
    }
  }
  if (node.propValues !== undefined) {
    check(node.kind === 'instance', '只有实例可以覆盖组件属性')
    check(Array.isArray(node.propValues) && node.propValues.length <= 16, '实例属性最多 16 项')
    const ids = new Set<string>()
    for (const item of node.propValues) {
      record(item, ['id', 'value'])
      const { id, value } = item
      check(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !ids.has(id), '实例属性标识无效或重复')
      check(typeof value === 'boolean' || (withinLimit(value, 500) && value.trim()), '实例属性需要布尔值或 1 至 500 字的文案')
      ids.add(id)
    }
  }
}

const patchFields = [
  'text',
  'textRuns',
  'asset',
  'href',
  'style',
  'tablet',
  'mobile',
  'form',
  'widget',
  'toggleTarget',
  'hidden',
  'name',
  'locked',
  'reusable',
  'allowNested',
  'componentProps',
  'propValues',
  'tokenRefs',
  'variants',
  'variantId',
  'customText',
  'textOverrides',
  'steps',
  'motion',
] satisfies (keyof NodePatch)[]
const nodeFields = ['id', 'kind', 'children', 'sourceId', ...patchFields]
const pageLimit = 40

function checkLevel(depth: number) {
  check(depth <= 10, '节点最多嵌套 10 层')
}

function validateVariants(value: unknown, scope: ReferenceScope) {
  check(Array.isArray(value) && value.length <= 8, '每个组件最多有 8 个外观变体')
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const entry of value) {
    record(entry, ['id', 'name', 'style'])
    const { id, name, style } = entry
    check(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !ids.has(id), '变体标识无效或重复')
    check(withinLimit(name, 32) && name.trim() && !names.has(name.trim()), '变体名称应为 1 至 32 个字符且不可重复')
    ids.add(id)
    names.add(name.trim())
    record(style, variantFields)
    check(Object.keys(style).length, '变体需要至少一项样式')
    validateStyle(style, scope)
  }
}

function validateMotion(value: unknown, kind: NodeKind) {
  check(kind !== 'instance', '关联实例的动效跟随源组件')
  record(value, ['trigger', 'clips', 'transition'])
  const { trigger, clips, transition } = value
  check(motionTriggers.some((key) => key === trigger), '动效触发条件无效')
  check(trigger !== 'click' || kind === 'button', '仅按钮可使用点按触发')
  check(Array.isArray(clips) && clips.length <= clipLimit, '时间轴最多包含 8 个片段')
  check(clips.length || (transition !== undefined && trigger === 'enter'), '请添加动效片段或设置状态过渡')
  function time(ms: unknown, range: { min: number; max: number }) {
    check(typeof ms === 'number' && Number.isInteger(ms) && ms >= range.min && ms <= range.max,
      `动效时间须为 ${range.min} 至 ${range.max} 毫秒的整数`)
  }
  for (const clip of clips) {
    record(clip, ['effect', 'duration', 'delay', 'easing', 'curve'])
    check(clip.curve === undefined || validCurve(clip.curve), '缓动控制点需要四个 0 至 1 的数值')
    check(motionEffects.some((key) => key === clip.effect), '动效片段类型无效')
    check(motionEasings.some((key) => key === clip.easing), '动效缓动曲线无效')
    time(clip.duration, motionRanges.duration)
    time(clip.delay, motionRanges.delay)
  }
  if (transition !== undefined) {
    record(transition, ['effect', 'duration', 'easing'])
    check(stateEffects.some((key) => key === transition.effect), '状态过渡类型无效')
    check(motionEasings.some((key) => key === transition.easing), '过渡缓动曲线无效')
    time(transition.duration, motionRanges.transition)
  }
}

function validateTextRuns(value: unknown, text: string, kind: NodeKind, scope: ReferenceScope) {
  check(supportsRichText(kind), '该图层不支持局部文字样式')
  check(
    Array.isArray(value) && value.length > 0 && value.length <= maxTextRuns &&
      Object.getPrototypeOf(value) === Array.prototype && Reflect.ownKeys(value).length === value.length + 1,
    '局部文字样式须为 1 至 64 个连续数组项',
  )
  const boundary = orderedTextBoundary(text)
  let previous = 0
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, i)
    check(descriptor?.enumerable && 'value' in descriptor, '文字片段结构无效')
    const item: unknown = descriptor.value
    record(item, ['start', 'end', 'style'])
    const { start, end, style } = item
    check(typeof start === 'number' && typeof end === 'number' && Number.isInteger(start) && Number.isInteger(end) &&
      start >= previous && start < end && end <= text.length, '文字片段须有序、不重叠且位于原文内')
    check(boundary(start, 'start') === start && boundary(end, 'end') === end, '文字片段不能拆分字符或变量')
    record(style, textRunFields)
    check(Object.keys(style).length, '文字片段样式不能为空')
    validateStyle(style, scope)
    previous = end
  }
}

function validateContent(node: Record<string, unknown>, scope: ReferenceScope) {
  check(isKind(node.kind) && typeof node.text === 'string', '节点类型或文本无效')
  if (node.textRuns !== undefined) validateTextRuns(node.textRuns, node.text, node.kind, scope)
  if (node.motion !== undefined) validateMotion(node.motion, node.kind)
  if (node.name !== undefined) check(withinLimit(node.name, 60), '图层名称应为不超过 60 个字符的文本')
  if (node.locked !== undefined) check(typeof node.locked === 'boolean', '图层锁定状态无效')
  if (node.reusable !== undefined) check(typeof node.reusable === 'boolean', '图层复用状态无效')
  validateSystemFields(node)
  if (node.variants !== undefined) {
    check(node.reusable, '只有源组件能保存变体，请先移除变体')
    validateVariants(node.variants, scope)
  }
  if (node.variantId !== undefined)
    check(node.kind === 'instance' && typeof node.variantId === 'string', '仅实例可选择变体')
  if (node.kind === 'instance') {
    check(typeof node.sourceId === 'string' && node.sourceId.trim(), '实例必须指定源图层')
    check(!node.reusable, '实例不能设为可复用组件')
    if (node.customText !== undefined) check(withinLimit(node.customText, 500), '实例文案不能超过 500 个字符')
    if (node.textOverrides !== undefined) validateTextOverrides(node.textOverrides)
  } else {
    check(
      node.sourceId === undefined && node.customText === undefined && node.textOverrides === undefined,
      '只有实例可以指定来源或自定义文案',
    )
  }
  if (node.asset !== undefined) check(node.kind === 'image' && isAsset(node.asset, scope), '图片素材键无效')
  if (node.href !== undefined) check(node.kind === 'button' && isHref(node.href), '按钮链接无效')
  if (node.kind === 'form') validateForm(node.form)
  else check(node.form === undefined, '只有表单可以设置表单配置')
  if (node.kind === 'widget') validateWidget(node.widget, scope)
  else check(node.widget === undefined, '只有组件可以设置组件配置')
  if (node.hidden !== undefined)
    check(node.kind === 'section' && typeof node.hidden === 'boolean', '只有区块可以设置初始隐藏状态')
  if (node.toggleTarget !== undefined)
    check(node.kind === 'button' && typeof node.toggleTarget === 'string', '按钮切换目标无效')
  if (node.steps !== undefined) {
    check(node.kind === 'button' || node.kind === 'form', '只有按钮和表单可以设置交互流程')
    validateSteps(node.steps)
    if (node.steps.length)
      check(!node.toggleTarget && (!node.href || node.href === '#'), '设置交互流程前请清空链接和切换目标')
  }
  validateStyle(node.style, scope)
  if (node.tablet !== undefined) validateStyle(node.tablet, scope)
  if (node.mobile !== undefined) validateStyle(node.mobile, scope)
}

interface DesignIndex {
  limit: number
  scope: ReferenceScope
  ids: Set<string>
  names: Set<string>
  remaining: number
}

function newIndex(scope: ReferenceScope, version: 1 | 2 = 1): DesignIndex {
  const limit = version === 2 ? projectNodeLimit : pageNodeLimit
  return { scope, ids: new Set(), names: new Set(), remaining: limit, limit }
}

function validateNodes(nodes: unknown, index: DesignIndex, depth = 1) {
  function visit(list: unknown, level: number) {
    check(Array.isArray(list), '节点列表无效')
    checkLevel(level)
    check(list.length <= index.remaining, '项目最多包含 ' + index.limit + ' 个节点')
    index.remaining -= list.length
    for (const node of list) {
      record(node, nodeFields)
      register(node.id, index.ids)
      validateContent(node, index.scope)
      check(Array.isArray(node.children), '子节点列表无效')
      if (node.children.length) {
        check(node.kind === 'section', '只有区块可以包含子节点')
        visit(node.children, level + 1)
      }
    }
  }
  visit(nodes, depth)
}

function registerName(name: unknown, names: Set<string>) {
  check(typeof name === 'string' && name.trim(), '页面名称不能为空')
  check(!names.has(name.trim()), '页面名称不能重复')
  names.add(name.trim())
}

function validatePage(page: unknown, index: DesignIndex) {
  record(page, ['id', 'name', 'nodes'])
  register(page.id, index.ids)
  registerName(page.name, index.names)
  validateNodes(page.nodes, index)
}

// 仅遍历已检查过深度和节点类型的树，不展开实例。
function visitNodes(
  nodes: DesignNode[],
  visit: (node: DesignNode, nestingBlocked: boolean) => void,
  nestingBlocked = false,
) {
  for (const node of nodes) {
    visit(node, nestingBlocked)
    if (node.children.length) visitNodes(node.children, visit, nestingBlocked || (!!node.reusable && !node.allowNested))
  }
}

function targetsSection(step: FlowStep) {
  return step.action !== 'navigate' && step.action !== 'notice'
}

function checkPropertyTargets(source: DesignNode) {
  if (!source.componentProps?.length) return
  const nodes = new Map<string, DesignNode>()
  visitNodes([source], (node) => nodes.set(node.id, node))
  for (const prop of source.componentProps) {
    const node = nodes.get(prop.targetId)
    check(
      node && (prop.kind === 'visible' ? node !== source && node.kind === 'section' : canOverrideText(node)),
      '组件属性目标无效，删除或移出图层前请先移除对应属性',
    )
  }
}

function checkOverrideTargets(source: DesignNode, instances: DesignNode[]) {
  for (const item of instances) {
    for (const { id, value } of item.propValues ?? []) {
      const prop = source.componentProps?.find((entry) => entry.id === id)
      check(prop, '实例引用的组件属性不存在，请先重置对应属性')
      check(prop.kind === 'text' ? typeof value === 'string' : typeof value === 'boolean', '实例属性类型不匹配')
      if (prop.kind === 'text') {
        const legacy = prop.targetId === source.id
          ? item.customText
          : item.textOverrides?.some((v) => v.id === prop.targetId)
        check(!legacy, '同一图层不能同时使用组件属性和旧文案覆盖')
      }
    }
    check(
      !item.variantId || source.variants?.some((v) => v.id === item.variantId),
      '实例引用的变体不存在，请先切换实例外观',
    )
  }
  if (!instances.some((item) => item.textOverrides?.length)) return
  // 根文案由 customText 管理。只收集一次可覆盖的后代，不按实例重复遍历源。
  const allowed = new Set<string>()
  visitNodes(source.children, (node) => {
    if (canOverrideText(node)) allowed.add(node.id)
  })
  for (const item of instances) {
    for (const entry of item.textOverrides ?? [])
      check(allowed.has(entry.id), '实例文案只能覆盖源组件内支持自定义文案的子图层')
  }
}

function validateReferences(pages: DesignPage[], styleTokens?: StyleToken[]) {
  const pageIds = new Set(pages.map((page) => page.id))
  const tokens = new Map(styleTokens?.map((item) => [item.id, item.kind]))
  const sources = new Map<string, DesignNode>()
  const uses = new Map<string, DesignNode[]>()

  // 同一套区块引用规则分别用于整页与已被引用的源子树，允许跨根和前向引用。
  function checkScope(nodes: DesignNode[], source: boolean) {
    let count = 0
    const sections = new Set<string>()
    const targets = new Set<string>()
    visitNodes(nodes, (node, nestingBlocked) => {
      check(++count <= pageNodeLimit, '每页最多包含 1000 个节点')
      if (node.kind === 'section') sections.add(node.id)
      if (!source && node.sourceId) {
        check(!nestingBlocked, '请在项目组件库中为源容器开启嵌套')
        const instances = uses.get(node.sourceId)
        if (instances) instances.push(node)
        else uses.set(node.sourceId, [node])
      }
      if (!source) {
        for (const ref of node.tokenRefs ?? [])
          check(tokens.get(ref.tokenId) === tokenKinds[ref.field], '样式令牌不存在或类型不匹配，请先解除引用')
        if (node.reusable) {
          checkPropertyTargets(node)
          sources.set(node.id, node)
        }
      }
      if (node.toggleTarget) targets.add(node.toggleTarget)
      if (node.steps) {
        for (const step of node.steps) {
          if (step.action === 'navigate') check(pageIds.has(step.target), '跳转目标必须是项目内的页面')
          if (targetsSection(step)) targets.add(step.target)
          if (step.condition) targets.add(step.condition.sectionId)
        }
      }
    })
    for (const target of targets)
      check(sections.has(target), source ? '实例源的交互只能引用组件内的区块' : '交互目标须为当前页面的区块')
  }

  for (const page of pages) checkScope(page.nodes, false)
  if (!uses.size) return
  const error = expansionError(pages.map((page) => page.nodes), sources)
  if (error) throw new Error(error)
  for (const [id, instances] of uses) {
    const source = sources.get(id)
    check(source, '找不到可复用源图层，请先解除关联实例')
    checkScope([source], true)
    checkOverrideTargets(source, instances)
  }
}

function validateBreakpoints(value: unknown) {
  record(value, ['mobile', 'tablet', 'stackAt'])
  const error = breakpointError(value)
  check(!error, error)
}

function validatePresentation(value: unknown): asserts value is Presentation {
  record(value, [...Object.keys(presentationDefaults), 'brandText', 'footerText', 'groups', 'translations'])
  const valid = (s: unknown, max: number) => typeof s === 'string' && !!s.trim() && [...s].length <= max
  check((value.brandText === undefined || valid(value.brandText, 64)) &&
    (value.footerText === undefined || valid(value.footerText, 180)), '项目页眉或页脚文案无效')
  if (value.groups !== undefined) {
    check(Array.isArray(value.groups) && value.groups.length > 0 && value.groups.length <= 40, '导航分组数量无效')
    const seen = new Set<string>()
    for (const item of value.groups) {
      record(item, ['id', 'label'])
      register(item.id, seen)
      check(valid(item.label, 24), '导航分组名称无效')
    }
  }
  if (value.translations !== undefined) {
    check(Array.isArray(value.translations) && value.translations.length > 0 && value.translations.length <= 2080, '译文数量无效')
    const seen = { en: new Set<string>(), 'zh-TW': new Set<string>() }
    for (const item of value.translations) {
      record(item, ['id', 'source', 'locale', 'text'])
      check((item.locale === 'en' || item.locale === 'zh-TW') && valid(item.source, 4000) &&
        typeof item.text === 'string' && valid(item.text, 4000) && !item.text.includes('{{'), '译文语言或内容无效')
      register(item.id, seen[item.locale])
    }
  }
  check(layouts.some((v) => value.layout === v) && motions.some((v) => value.motion === v) &&
    easings.some((v) => value.easing === v) && locales.some((v) => value.locale === v) &&
    typeof value.languageSwitch === 'boolean' && typeof value.speed === 'number' &&
    Number.isInteger(value.speed) && value.speed >= 50 && value.speed <= 200, '项目布局、动效或语言配置无效')
}

function inspect(value: unknown): DesignIndex {
  record(value, ['schemaVersion', 'pages', 'variables', 'media', 'styleTokens', 'styleThemes', 'breakpoints', 'presentation', 'collections'])
  if (value.collections !== undefined) validateCollections(value.collections)
  if (value.presentation !== undefined) validatePresentation(value.presentation)
  if (value.breakpoints !== undefined) validateBreakpoints(value.breakpoints)
  check(value.schemaVersion === 1 || value.schemaVersion === 2, '不支持的设计文档版本')
  check(
    Array.isArray(value.pages) && value.pages.length >= 1 && value.pages.length <= pageLimit,
    '页面数量应为 1 至 40',
  )
  if (value.variables !== undefined) validateVariables(value.variables)
  if (value.styleTokens !== undefined) validateTokens(value.styleTokens)
  if (value.styleThemes !== undefined) validateThemes(value.styleThemes, value.styleTokens)
  if (value.media !== undefined) validateMedia(value.media)
  const index = newIndex(value.media ?? [], value.schemaVersion)
  for (const page of value.pages) validatePage(page, index)
  validateReferences(value.pages, value.styleTokens)
  return index
}

export function validateDesign(value: unknown): asserts value is DesignDoc {
  inspect(value)
}

interface Position {
  node: DesignNode
  index: number
  parent?: Position
}

export function locate(nodes: DesignNode[], id: string, parent?: Position): Position | undefined {
  function search(list: DesignNode[], depth: number, owner?: Position): Position | undefined {
    checkLevel(depth)
    for (const [index, node] of list.entries()) {
      const position = { node, index, parent: owner }
      if (node.id === id) return position
      if (node.children.length) {
        const found = search(node.children, depth + 1, position)
        if (found) return found
      }
    }
  }
  return search(nodes, 1, parent)
}

export function findNode(nodes: DesignNode[], id: string): DesignNode | undefined {
  return locate(nodes, id)?.node
}

function checkUnlocked(position?: Position) {
  for (let cursor = position; cursor; cursor = cursor.parent) check(!cursor.node.locked, '请先解锁所在区块')
}

function checkTreeUnlocked(node: DesignNode) {
  check(!node.locked, '请先解锁图层')
  node.children.forEach(checkTreeUnlocked)
}

// 按命令执行时的引用判断，不能在同一批次里先删除源、再用同 ID 的新图层顶替。
function checkUnusedSources(doc: DesignDoc, removed: DesignNode[]) {
  const ids = new Set<string>()
  visitNodes(removed, (node) => {
    if (node.reusable) ids.add(node.id)
  })
  if (!ids.size) return
  for (const page of doc.pages) {
    visitNodes(page.nodes, (node) => {
      check(!node.sourceId || !ids.has(node.sourceId), '请先解除该组件的所有关联实例')
    })
  }
}

function checkPropChange(doc: DesignDoc, source: DesignNode, next: DesignNode) {
  if (!source.componentProps?.length || source.componentProps === next.componentProps) return
  // 属性可改名，但不能在批次中删除后借用同一 ID 指向另一个图层。
  const changed = new Set<string>()
  for (const prop of source.componentProps) {
    const field = next.componentProps?.find((item) => item.id === prop.id)
    if (field?.kind !== prop.kind || field.targetId !== prop.targetId) changed.add(prop.id)
  }
  if (!changed.size) return
  for (const page of doc.pages) {
    visitNodes(page.nodes, (item) => {
      if (item.sourceId === source.id)
        check(!item.propValues?.some((value) => changed.has(value.id)), '请先重置所有实例中的该属性')
    })
  }
}

function checkLeavingSource(doc: DesignDoc, from: Position, to?: Position) {
  // 移动整棵子树时，仅保护这次真正离开的源；源内部换父级、重排不影响覆盖。
  const leaving = new Set<string>()
  for (let cursor = from.parent; cursor; cursor = cursor.parent) {
    if (cursor.node.reusable) leaving.add(cursor.node.id)
  }
  for (let cursor = to; cursor; cursor = cursor.parent) leaving.delete(cursor.node.id)
  if (!leaving.size) return
  const ids = new Set<string>()
  visitNodes([from.node], (node) => ids.add(node.id))
  for (let cursor = from.parent; cursor; cursor = cursor.parent) {
    if (leaving.has(cursor.node.id))
      check(!cursor.node.componentProps?.some((prop) => ids.has(prop.targetId)), '请先移除引用该图层的组件属性')
  }
  for (const page of doc.pages) {
    visitNodes(page.nodes, (node) => {
      if (!node.sourceId || !leaving.has(node.sourceId)) return
      check(
        !node.textOverrides?.some((item) => ids.has(item.id)),
        '该图层仍有实例文案覆盖，请先重置对应的子图层文案，再删除或移出源组件',
      )
    })
  }
}

function destination(nodes: DesignNode[], to: Destination) {
  record(to, ['parentId', 'index'])
  const parent = to.parentId === null ? undefined : locate(nodes, to.parentId)
  check(to.parentId === null || parent?.node.kind === 'section', '目标区块不存在')
  checkUnlocked(parent)
  const list = parent ? parent.node.children : nodes
  check(Number.isInteger(to.index) && to.index >= 0 && to.index <= list.length, '目标位置越界')
  return parent
}

// 从编辑点向根逐层复制，只替换路径上的数组和祖先，其他分支保留引用。
function splice(
  nodes: DesignNode[],
  parent: Position | undefined,
  index: number,
  remove: number,
  ...items: DesignNode[]
): DesignNode[] {
  const next = (parent ? parent.node.children : nodes).slice()
  next.splice(index, remove, ...items)
  if (!parent) return next
  return splice(nodes, parent.parent, parent.index, 1, { ...parent.node, children: next })
}

function copyForm(form: FormConfig, renew = false): FormConfig {
  const fields = form.fields.map((field) => ({ ...field, id: renew ? crypto.randomUUID() : field.id }))
  return { ...form, fields, ...(form.records && { records: { ...form.records } }) }
}

function copyWidget(widget: WidgetConfig): WidgetConfig {
  const copy = { ...widget, items: widget.items.map((item) => ({ ...item })) }
  if (widget.dataset) copy.dataset = { ...widget.dataset }
  return copy
}

function copyOverrides(items: InstanceText[]) {
  // 复制实例仍关联同一个源，子层 ID 不随副本自己的节点 ID 更换。
  return items.map((item) => ({ ...item }))
}

const keepId = (id: string) => id

function copySteps(
  steps: FlowStep[],
  section: (id: string) => string | undefined = keepId,
  page: (id: string) => string | undefined = keepId,
) {
  const copies: FlowStep[] = []
  for (const step of steps) {
    let target: string | undefined = step.target
    if (targetsSection(step)) target = section(target)
    else if (step.action === 'navigate') target = page(target)
    if (!target) continue
    const copy = { ...step, target }
    if (step.condition) {
      const sectionId = section(step.condition.sectionId)
      // 丢失条件时整步失效，不能降级为无条件执行。
      if (!sectionId) continue
      copy.condition = { ...step.condition, sectionId }
    }
    copies.push(copy)
  }
  return copies
}

interface CopyOptions {
  rootId?: string
  page?: { from: string; to: string }
  externalSections?: ReadonlySet<string>
  pageIds?: ReadonlySet<string>
}

function copyRuns(runs: TextRun[]) {
  return runs.map(({ start, end, style }) => ({ start, end, style: { ...style } }))
}

function copyVariants(variants: ComponentVariant[]) {
  return variants.map((entry) => ({ ...entry, style: { ...entry.style } }))
}

function copyNodes(nodes: DesignNode[], renew: boolean, options: CopyOptions = {}): DesignNode[] {
  const { page, externalSections } = options
  const sections = new Map<string, string>()
  const triggers: DesignNode[] = []
  function sectionId(id: string) {
    return sections.get(id) ?? (externalSections && !externalSections.has(id) ? undefined : id)
  }
  function pageId(id: string) {
    if (page && id === page.from) return page.to
    return options.pageIds && !options.pageIds.has(id) ? undefined : id
  }
  function clone(node: DesignNode): DesignNode {
    const copy = {
      ...node,
      id: options.rootId && node === nodes[0] ? options.rootId : renew ? crypto.randomUUID() : node.id,
      style: copyStyle(node.style),
      children: node.children.map(clone),
    }
    // 副本不重复注册组件。复制关联实例时仍跟随原来的源图层。
    if (renew) {
      delete copy.reusable
      delete copy.allowNested
      delete copy.componentProps
      delete copy.variants
    } else if (node.variants) copy.variants = copyVariants(node.variants)
    if (!renew && node.componentProps) copy.componentProps = node.componentProps.map((item) => ({ ...item }))
    if (node.propValues) copy.propValues = node.propValues.map((item) => ({ ...item }))
    if (node.tokenRefs) copy.tokenRefs = node.tokenRefs.map((item) => ({ ...item }))
    if (node.tablet) copy.tablet = copyStyle(node.tablet)
    if (node.mobile) copy.mobile = copyStyle(node.mobile)
    if (node.form) copy.form = copyForm(node.form, renew)
    if (node.widget) copy.widget = copyWidget(node.widget)
    if (node.motion) copy.motion = copyMotion(node.motion)
    if (node.textRuns) copy.textRuns = copyRuns(node.textRuns)
    if (node.textOverrides) copy.textOverrides = copyOverrides(node.textOverrides)
    if (renew && node.kind === 'section') sections.set(node.id, copy.id)
    if (node.steps || node.toggleTarget) triggers.push(copy)
    // 剪贴板可能早于蓝图删页，粘贴不能把已清理的链接带回项目。
    if (copy.href?.startsWith('#') && copy.href !== '#') {
      const id = pageId(copy.href.slice(1))
      if (id) copy.href = '#' + id
      else delete copy.href
    }
    return copy
  }
  const copies = nodes.map(clone)
  // 整个复制范围共用映射，跨根和前向引用都在新 ID 齐备后回填。
  for (const trigger of triggers) {
    if (trigger.toggleTarget) trigger.toggleTarget = sectionId(trigger.toggleTarget) ?? ''
    if (trigger.steps) trigger.steps = copySteps(trigger.steps, sectionId, pageId)
  }
  return copies
}

export function cloneManyForPaste(nodes: DesignNode[], page: DesignPage, pages?: DesignPage[]): DesignNode[] {
  // 原件可能仍在目标页，分开登记以免误判重复。多选共享 ID 映射，不额外占用嵌套层级。
  validatePage(page, newIndex('deferred'))
  validateNodes(nodes, newIndex('deferred'))
  const externalSections = new Set<string>()
  visitNodes(page.nodes, (node) => {
    if (node.kind === 'section') externalSections.add(node.id)
  })
  return copyNodes(nodes, true, {
    externalSections,
    pageIds: pages && new Set(pages.map((p) => p.id)),
  })
}

export function cloneForPaste(node: DesignNode, page: DesignPage): DesignNode {
  return cloneManyForPaste([node], page)[0]
}

function updateTriggers(nodes: DesignNode[], update: (node: DesignNode) => DesignNode): DesignNode[] {
  let result = nodes
  for (const [i, node] of nodes.entries()) {
    let next = node
    if (node.kind === 'button' || node.kind === 'form') next = update(node)
    else if (node.children.length) {
      const children = updateTriggers(node.children, update)
      if (children !== node.children) next = { ...node, children }
    }
    if (next !== node) {
      // 清除引用也是编辑；沿变更路径逐层检查，不能借删除目标改写锁定分支。
      check(!node.locked, '请先解锁引用目标的图层或所在区块')
      if (result === nodes) result = nodes.slice()
      result[i] = next
    }
  }
  return result
}

function removeSteps(node: DesignNode, matches: (step: FlowStep) => boolean) {
  if (!node.steps?.some(matches)) return node
  return { ...node, steps: node.steps.filter((step) => !matches(step)) }
}

function detachTargets(nodes: DesignNode[], removed: DesignNode) {
  if (removed.kind !== 'section') return nodes
  const ids = new Set<string>()
  visitNodes([removed], (node) => {
    if (node.kind === 'section') ids.add(node.id)
  })
  return updateTriggers(nodes, (node) => {
    if (node.toggleTarget && ids.has(node.toggleTarget)) return { ...node, toggleTarget: '' }
    return removeSteps(node, (step) => {
      if (step.condition && ids.has(step.condition.sectionId)) return true
      return targetsSection(step) && ids.has(step.target)
    })
  })
}

function sameStyle(a?: NodeStyle, b?: NodeStyle) {
  if (a === b) return true
  if (!a || !b) return false
  return styleFields.every((key) => {
    if (key === 'shadows') return sameShadows(a.shadows, b.shadows)
    if (key === 'gradientStops') return sameGradientStops(a.gradientStops, b.gradientStops)
    if (key === 'shapePoints' && a.shapePoints && b.shapePoints)
      return a.shapePoints.length === b.shapePoints.length && a.shapePoints.every((v, i) => v === b.shapePoints?.[i])
    return a[key] === b[key]
  })
}

function sameForm(a?: FormConfig, b?: FormConfig) {
  if (a === b) return true
  if (!a || !b || a.submit !== b.submit || a.success !== b.success || a.fields.length !== b.fields.length)
    return false
  if (
    a.records?.name !== b.records?.name ||
    a.records?.access !== b.records?.access ||
    a.records?.workflow !== b.records?.workflow
  ) return false
  return a.fields.every((field, i) => {
    const other = b.fields[i]
    return (
      field.id === other.id &&
      field.label === other.label &&
      field.kind === other.kind &&
      field.required === other.required
    )
  })
}

function sameWidget(a?: WidgetConfig, b?: WidgetConfig) {
  if (a === b) return true
  if (!a || !b || a.kind !== b.kind || a.items.length !== b.items.length) return false
  if (a.dataset?.label !== b.dataset?.label || a.dataset?.value !== b.dataset?.value ||
      a.dataset?.pageSize !== b.dataset?.pageSize || a.dataset?.searchable !== b.dataset?.searchable ||
      a.dataset?.sortable !== b.dataset?.sortable || a.dataset?.feed !== b.dataset?.feed) return false
  return a.items.every(({ label, value, asset }, i) => {
    const other = b.items[i]
    return label === other.label && value === other.value && asset === other.asset
  })
}

function sameOverrides(a?: InstanceText[], b?: InstanceText[]) {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every(({ id, text }, i) => id === b[i].id && text === b[i].text)
}

function sameSteps(a?: FlowStep[], b?: FlowStep[]) {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every((step, i) => {
    const other = b[i]
    return (
      step.action === other.action &&
      step.target === other.target &&
      step.condition?.sectionId === other.condition?.sectionId &&
      step.condition?.state === other.condition?.state
    )
  })
}

function sameVariants(a?: ComponentVariant[], b?: ComponentVariant[]) {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every(
    (entry, i) => entry.id === b[i].id && entry.name === b[i].name && sameStyle(entry.style, b[i].style),
  )
}

function sameContent(a: DesignNode, b: DesignNode) {
  return (
    a.text === b.text &&
    sameRuns(a.textRuns, b.textRuns) &&
    a.name === b.name &&
    a.locked === b.locked &&
    a.reusable === b.reusable &&
    a.allowNested === b.allowNested &&
    sameRecords(a.componentProps, b.componentProps) &&
    sameRecords(a.propValues, b.propValues) &&
    sameRecords(a.tokenRefs, b.tokenRefs) &&
    a.variantId === b.variantId &&
    sameVariants(a.variants, b.variants) &&
    a.sourceId === b.sourceId &&
    a.customText === b.customText &&
    sameOverrides(a.textOverrides, b.textOverrides) &&
    a.asset === b.asset &&
    a.href === b.href &&
    a.toggleTarget === b.toggleTarget &&
    a.hidden === b.hidden &&
    sameSteps(a.steps, b.steps) &&
    sameMotion(a.motion, b.motion) &&
    sameForm(a.form, b.form) &&
    sameWidget(a.widget, b.widget) &&
    sameStyle(a.style, b.style) &&
    sameStyle(a.tablet, b.tablet) &&
    sameStyle(a.mobile, b.mobile)
  )
}

function patched(node: DesignNode, patch: NodePatch, scope: ReferenceScope) {
  record(patch, patchFields)
  if (node.locked) check(patch.locked === false && Object.keys(patch).length === 1, '请先单独解锁图层')
  const next = { ...node, ...patch }
  // 行内编辑、旧版属性栏、批量文案提案只传原文；旧范围不能套在另一份内容上。
  if (next.textRuns === undefined || (next.text !== node.text && !('textRuns' in patch))) delete next.textRuns
  if (node.reusable && !next.reusable) {
    if (Array.isArray(next.componentProps) && !next.componentProps.length) delete next.componentProps
    if (!('allowNested' in patch)) delete next.allowNested
  }
  if (node.reusable && !next.reusable && Array.isArray(next.variants) && !next.variants.length)
    delete next.variants
  validateContent(next, scope)
  if (sameContent(node, next)) return node
  if (patch.textRuns) next.textRuns = copyRuns(patch.textRuns)
  if (patch.style) next.style = copyStyle(patch.style)
  if (patch.tablet) next.tablet = copyStyle(patch.tablet)
  if (patch.mobile) next.mobile = copyStyle(patch.mobile)
  if (patch.form) next.form = copyForm(patch.form)
  if (patch.widget) next.widget = copyWidget(patch.widget)
  if (patch.textOverrides) next.textOverrides = copyOverrides(patch.textOverrides)
  if (patch.tokenRefs) next.tokenRefs = patch.tokenRefs.map((item) => ({ ...item }))
  if (patch.propValues) next.propValues = patch.propValues.map((item) => ({ ...item }))
  if (patch.componentProps && next.reusable) next.componentProps = patch.componentProps.map((item) => ({ ...item }))
  if (patch.steps) next.steps = copySteps(patch.steps)
  if (patch.motion) next.motion = copyMotion(patch.motion)
  else if ('motion' in patch) delete next.motion
  if (patch.variants) next.variants = copyVariants(patch.variants)
  return next
}

function childDepth(parent?: Position) {
  let depth = 1
  for (let cursor = parent; cursor; cursor = cursor.parent) depth++
  return depth
}

function checkDepth(node: DesignNode, depth: number) {
  checkLevel(depth)
  for (const child of node.children) checkDepth(child, depth + 1)
}

type NodeCommand = Extract<
  Command,
  { type: 'insert' | 'patch' | 'duplicate' | 'remove' | 'move' | 'group' | 'ungroup' | 'detach' }
>

// 组合沿用原容器各断点的排布和间距，不重复套用内边距、背景或绝对定位。
function groupLayout(style: NodeStyle, count: number): NodeStyle {
  const layout: NodeStyle = {}
  if (style.direction) layout.direction = style.direction
  if (style.align) layout.align = style.align
  if (style.gap !== undefined) layout.gap = style.gap
  if (style.wrap !== undefined) layout.wrap = style.wrap
  if (style.rowGap !== undefined) layout.rowGap = style.rowGap
  if (style.columnGap !== undefined) layout.columnGap = style.columnGap
  if (style.columns !== undefined) layout.columns = Math.min(count, style.columns)
  // 断点可只覆盖一列而不设置 columns；组合只保留子项数量能用到的轨道。
  for (const key of gridTrackKeys.slice(0, count)) {
    if (style[key] !== undefined) layout[key] = style[key]
  }
  return layout
}
function groupNodes(
  nodes: DesignNode[],
  command: Extract<Command, { type: 'group' }>,
  getIndex: () => DesignIndex,
) {
  record(command, ['type', 'id', 'ids'])
  const { ids, id } = command
  check(Array.isArray(ids) && ids.length >= 2 && ids.length <= pageNodeLimit, '请至少选择两个图层')
  const selected = new Set(ids)
  check(selected.size === ids.length, '组合图层不能重复')
  const source = locate(nodes, ids[0])
  check(source, '当前页面找不到该节点')
  const { parent } = source
  checkUnlocked(parent)
  const siblings = parent ? parent.node.children : nodes
  const children = siblings.filter((node) => selected.has(node.id))
  check(children.length === ids.length, '只能组合同一父级下的图层')
  const depth = childDepth(parent) + 1
  for (const child of children) {
    checkTreeUnlocked(child)
    checkDepth(child, depth)
  }
  const index = getIndex()
  check(index.remaining > 0, '项目最多包含 ' + index.limit + ' 个节点')
  register(id, index.ids)
  // 按画布顺序选取，不按点击顺序重排；未选中的兄弟保持相对顺序。
  const next = siblings.filter((node) => !selected.has(node.id))
  const group: DesignNode = {
    id,
    kind: 'section',
    text: '组合',
    children,
    style: groupLayout(parent?.node.style ?? {}, children.length),
  }
  if (parent?.node.tablet) group.tablet = groupLayout(parent.node.tablet, children.length)
  if (parent?.node.mobile) group.mobile = groupLayout(parent.node.mobile, children.length)
  next.splice(siblings.indexOf(children[0]), 0, group)
  return splice(nodes, parent, 0, siblings.length, ...next)
}

function instanceSource(doc: DesignDoc, node: DesignNode) {
  check(node.kind === 'instance' && node.sourceId, '请选择关联实例')
  const source = sourcesFor(doc).get(node.sourceId)
  check(source, '找不到可复用源图层')
  return source
}

function edit(
  doc: DesignDoc,
  nodes: DesignNode[],
  command: NodeCommand,
  getIndex: () => DesignIndex,
  scope: ReferenceScope,
): DesignNode[] {
  if (command.type === 'group') return groupNodes(nodes, command, getIndex)
  if (command.type === 'insert') {
    record(command, ['type', 'node', 'to'])
    const parent = destination(nodes, command.to)
    // 先检查深度、总量和环，再递归拷贝外部传入的树。
    validateNodes([command.node], getIndex(), childDepth(parent))
    return splice(nodes, parent, command.to.index, 0, ...copyNodes([command.node], false))
  }

  const source = locate(nodes, command.id)
  check(source, '当前页面找不到该节点')
  const { node, index, parent } = source
  // 允许复制锁定的原件，但副本不能插入锁定的父级。
  checkUnlocked(parent)
  if (command.type !== 'patch' && command.type !== 'duplicate') checkTreeUnlocked(node)
  switch (command.type) {
    case 'patch': {
      record(command, ['type', 'id', 'patch'])
      const next = patched(node, command.patch, scope)
      if (node.reusable && !next.reusable) checkUnusedSources(doc, [{ ...node, children: [] }])
      checkPropChange(doc, node, next)
      // 已验证的目标只改文字或被重置时，不必在每次输入时重查整个项目。
      if (
        scope !== 'deferred' &&
        ('propValues' in command.patch ||
          ('customText' in command.patch && next.propValues?.length) ||
          command.patch.textOverrides?.some(({ id }) => !node.textOverrides?.some((item) => item.id === id)))
      )
        checkOverrideTargets(instanceSource(doc, node), [next])
      return next === node ? nodes : splice(nodes, parent, index, 1, next)
    }
    case 'detach': {
      record(command, ['type', 'id'])
      const original = instanceSource(doc, node)
      if (scope === 'deferred') {
        checkPropertyTargets(original)
        checkOverrideTargets(original, [node])
      }
      // 在建立映射时就保留实例 ID，保证内部指向源根的条件和动作改指副本根。
      const copies = copyNodes([resolveInstance(node, original)], true, { rootId: node.id })
      const registry = getIndex()
      registry.ids.delete(node.id)
      registry.remaining++
      validateNodes(copies, registry, childDepth(parent))
      return splice(nodes, parent, index, 1, ...copies)
    }
    case 'duplicate': {
      record(command, ['type', 'id'])
      const copies = copyNodes([node], true)
      validateNodes(copies, getIndex(), childDepth(parent))
      return splice(nodes, parent, index + 1, 0, ...copies)
    }
    case 'remove':
      record(command, ['type', 'id'])
      checkUnusedSources(doc, [node])
      checkLeavingSource(doc, source)
      return detachTargets(splice(nodes, parent, index, 1), node)
    case 'ungroup': {
      record(command, ['type', 'id'])
      check(node.kind === 'section' && node.children.length, '只能取消包含图层的组合')
      const shell = { ...node, children: [] }
      checkUnusedSources(doc, [shell])
      checkLeavingSource(doc, { ...source, node: shell })
      const expanded = splice(nodes, parent, index, 1, ...node.children)
      return detachTargets(expanded, shell)
    }
    case 'move': {
      record(command, ['type', 'id', 'to'])
      const { to } = command
      const target = destination(nodes, to)
      for (let cursor = target; cursor; cursor = cursor.parent) {
        check(cursor.node.id !== node.id, '不能移入自身或下级区块')
      }
      // 槽位取自删除前的列表；同级向后移动时只扣除一次源节点。
      const sameParent = target?.node.id === parent?.node.id
      const slot = sameParent && to.index > index ? to.index - 1 : to.index
      if (sameParent && slot === index) return nodes
      if (!sameParent) checkLeavingSource(doc, source, target)
      const depth = childDepth(target)
      if (depth > childDepth(parent)) checkDepth(node, depth)
      const rest = splice(nodes, parent, index, 1)
      // 删除可能改变目标祖先的下标，必须在新树上重新定位。
      const destinationParent = destination(rest, { ...to, index: slot })
      return splice(rest, destinationParent, slot, 0, node)
    }
    default:
      throw new Error('不支持的编辑命令')
  }
}

function sameMedia(a: MediaItem[] = [], b: MediaItem[] = []) {
  if (a === b) return true
  return (
    a.length === b.length &&
    a.every(({ id, name, src, favorite }, i) => {
      const other = b[i]
      return id === other.id && name === other.name && src === other.src && favorite === other.favorite
    })
  )
}

function sameVariables(a: Variable[] = [], b: Variable[] = []) {
  return (
    a === b || (a.length === b.length && a.every(({ key, value }, i) => key === b[i].key && value === b[i].value))
  )
}

function pageIndex(pages: DesignPage[], id: string) {
  const index = pages.findIndex((page) => page.id === id)
  check(index >= 0, '页面不存在')
  return index
}

// 历史快照和批次已逐步校验，只为新增 ID 重建轻量索引，不重验旧样式和素材。
function snapshotIndex(doc: DesignDoc, scope: ReferenceScope) {
  const index = newIndex(scope, doc.schemaVersion)
  for (const page of doc.pages) {
    index.ids.add(page.id)
    index.names.add(page.name.trim())
    visitNodes(page.nodes, (node) => {
      index.ids.add(node.id)
      index.remaining--
    })
  }
  return index
}

export function applyCommand(doc: DesignDoc, pageId: string, command: Command): DesignDoc {
  return applyToSnapshot(doc, pageId, command, inspect(doc))
}

// 仅同级、每个目标一次的纯样式修改可共用定位和祖先路径。未命中时丢弃局部副本，按原顺序执行。
function tryBatchStyles(doc: DesignDoc, current: number, commands: Command[]): DesignDoc | undefined {
  // 探测不能提前调用访问器，命令和补丁仍在定位、检查祖先锁之后按原规则校验。
  function patchAt(i: number): Extract<Command, { type: 'patch' }> | undefined {
    const step = Object.getOwnPropertyDescriptor(commands, i)?.value
    if (!step || typeof step !== 'object') return
    if (Object.getOwnPropertyDescriptor(step, 'type')?.value !== 'patch') return
    if (typeof Object.getOwnPropertyDescriptor(step, 'id')?.value !== 'string') return
    return step
  }
  if (Object.getPrototypeOf(commands) !== Array.prototype || Object.hasOwn(commands, Symbol.iterator)) return
  const first = patchAt(0)
  if (!first) return
  const page = doc.pages[current]
  const source = locate(page.nodes, first.id)
  if (!source) return
  const { parent } = source
  const siblings = parent ? parent.node.children : page.nodes
  if (siblings.length < commands.length) return
  checkUnlocked(parent)
  const positions = new Map<string, number>()
  for (const [i, node] of siblings.entries()) positions.set(node.id, i)
  let next = siblings
  for (let i = 0; i < commands.length; i++) {
    const step = i === 0 ? first : patchAt(i)
    if (!step) return
    const index = positions.get(step.id)
    if (index === undefined) return
    positions.delete(step.id)
    record(step, ['type', 'id', 'patch'])
    const { patch } = step
    if (!patch || typeof patch !== 'object') return
    const keys = Object.keys(patch)
    if (!keys.length || keys.some((key) => key !== 'style' && key !== 'tablet' && key !== 'mobile')) return
    const updated = patched(siblings[index], patch, 'deferred')
    if (updated === siblings[index]) continue
    if (next === siblings) next = siblings.slice()
    next[index] = updated
  }
  if (next === siblings) return doc
  const nodes = parent
    ? splice(page.nodes, parent.parent, parent.index, 1, { ...parent.node, children: next })
    : next
  const pages = doc.pages.slice()
  pages[current] = { ...page, nodes }
  return { ...doc, pages }
}

function applyToSnapshot(doc: DesignDoc, pageId: string, command: Command, index?: DesignIndex): DesignDoc {
  check(command && typeof command === 'object', '编辑命令无效')
  if (command.type !== 'batch') {
    const scope = doc.media ?? []
    return applySingle(doc, pageId, command, () => index ?? snapshotIndex(doc, scope), scope)
  }

  const current = pageIndex(doc.pages, pageId)
  let draft = doc
  let draftIndex: DesignIndex | undefined
  let remaining = 1000
  // 连续插入共用临时索引，逐步检查 ID、数量、深度和锁；允许稍后补齐引用。
  function getIndex() {
    return (draftIndex ??= snapshotIndex(draft, 'deferred'))
  }
  function run(batch: Extract<Command, { type: 'batch' }>, depth: number) {
    record(batch, ['type', 'commands'])
    check(depth <= 10, '批量操作嵌套过深或存在循环')
    check(Array.isArray(batch.commands) && batch.commands.length <= remaining, '批量操作无效或超过 1000 条命令')
    remaining -= batch.commands.length
    // 小批次不建索引；嵌套批次依赖前序草稿，仍逐条执行。
    if (depth === 1 && batch.commands.length >= 64) {
      const next = tryBatchStyles(doc, current, batch.commands)
      if (next) {
        draft = next
        return
      }
    }
    for (const step of batch.commands) {
      check(step && typeof step === 'object', '编辑命令无效')
      if (step.type === 'batch') {
        run(step, depth + 1)
        continue
      }
      draft = applySingle(draft, pageId, step, getIndex, 'deferred')
      if (step.type !== 'insert') draftIndex = undefined
    }
  }
  run(command, 1)
  if (draft === doc) return doc
  validateDesign(draft)
  return sameDesign(doc, draft) ? doc : draft
}

function applySingle(
  doc: DesignDoc,
  pageId: string,
  command: Exclude<Command, { type: 'batch' }>,
  getIndex: () => DesignIndex,
  scope: ReferenceScope,
): DesignDoc {
  const current = pageIndex(doc.pages, pageId)
  if (command.type === 'breakpoints') {
    record(command, ['type', 'value'])
    validateBreakpoints(command.value)
    if (sameBreakpoints(doc.breakpoints, command.value)) return doc
    const next = { ...doc }
    if (sameBreakpoints(command.value)) delete next.breakpoints
    else next.breakpoints = { ...command.value }
    return next
  }
  if (command.type === 'styleThemes') {
    record(command, ['type', 'styleThemes'])
    validateThemes(command.styleThemes, doc.styleTokens)
    if (sameThemes(doc.styleThemes, command.styleThemes)) return doc
    const next = { ...doc }
    if (!command.styleThemes.length) delete next.styleThemes
    else next.styleThemes = command.styleThemes.map(({ name, values }) => ({
      name, values: values.map((entry) => ({ ...entry })),
    }))
    return next
  }
  if (command.type === 'styleTokens') {
    record(command, ['type', 'styleTokens'])
    validateTokens(command.styleTokens)
    if (sameRecords(doc.styleTokens ?? [], command.styleTokens)) return doc
    const removed = new Set(doc.styleTokens?.filter((old) =>
      !command.styleTokens.some((token) => token.id === old.id && token.kind === old.kind),
    ).map((item) => item.id))
    if (removed.size) for (const page of doc.pages) {
      visitNodes(page.nodes, (node) => {
        check(!node.tokenRefs?.some((ref) => removed.has(ref.tokenId)), '令牌仍被引用，不能删除或更改类型')
      })
    }
    const next = { ...doc, styleTokens: command.styleTokens.map((token) => ({ ...token })) }
    // 删除令牌时同步清理历史配色，不能让同 ID 的新令牌继承旧值。
    if (removed.size && doc.styleThemes) {
      next.styleThemes = doc.styleThemes.map(({ name, values }) => ({
        name, values: values.filter(({ tokenId }) => !removed.has(tokenId)),
      })).filter((theme) => theme.values.length)
      if (!next.styleThemes.length) delete next.styleThemes
    }
    return next
  }
  if (command.type === 'media') {
    record(command, ['type', 'media'])
    check(Array.isArray(command.media), '素材列表无效')
    // 替换前检查全项目引用，不能让其他页面、断点或组件留下悬空资源。
    if (scope === 'deferred') validateMedia(command.media)
    else validateDesign({ ...doc, media: command.media })
    if (sameMedia(doc.media, command.media)) return doc
    return { ...doc, media: command.media.map((item) => ({ ...item })) }
  }
  if (command.type === 'collections') {
    record(command, ['type', 'collections'])
    validateCollections(command.collections)
    const data = JSON.stringify(command.collections)
    if (JSON.stringify(doc.collections ?? []) === data) return doc
    const next = { ...doc }
    if (command.collections.length) next.collections = JSON.parse(data)
    else delete next.collections
    return next
  }
  if (command.type === 'variables') {
    record(command, ['type', 'variables'])
    validateVariables(command.variables)
    if (sameVariables(doc.variables, command.variables)) return doc
    const retained = new Set(command.variables.map(({ key }) => key))
    const removed = doc.variables?.filter(({ key }) => !retained.has(key))
    if (removed?.length) {
      const counts = bindingCounts(doc)
      for (const { key } of removed) check(!counts.has(key), '变量「' + key + '」仍被引用，不能删除或改名')
    }
    return { ...doc, variables: command.variables.map((variable) => ({ ...variable })) }
  }

  const pages = doc.pages.slice()
  switch (command.type) {
    case 'transferRoot': {
      record(command, ['type', 'id', 'destination', 'edge'])
      const target = pageIndex(pages, command.destination)
      check(target !== current, '请指定其他页面')
      check(command.edge === 'start' || command.edge === 'end', '请选择页首或页尾')
      const root = pages[current].nodes.find(n => n.id === command.id)
      check(root, '找不到要移动的顶层图层')
      checkTreeUnlocked(root)
      // 保留标识和实例关系。待两页同时更新后再验证，不能用删除命令清除原有交互。
      pages[current] = { ...pages[current], nodes: pages[current].nodes.filter(n => n !== root) }
      const nodes = pages[target].nodes.slice()
      if (command.edge === 'start') nodes.unshift(root)
      else nodes.push(root)
      pages[target] = { ...pages[target], nodes }
      break
    }
    case 'addPage': {
      record(command, ['type', 'page'])
      check(pages.length < pageLimit, '项目最多包含 40 个页面')
      validatePage(command.page, getIndex())
      pages.push({ ...command.page, nodes: copyNodes(command.page.nodes, false) })
      break
    }
    case 'duplicatePage': {
      record(command, ['type', 'id', 'name'])
      check(pages.length < pageLimit, '项目最多包含 40 个页面')
      const source = pageIndex(pages, command.id)
      const id = crypto.randomUUID()
      const nodes = copyNodes(pages[source].nodes, true, { page: { from: command.id, to: id } })
      const page = { id, name: command.name, nodes }
      validatePage(page, getIndex())
      pages.splice(source + 1, 0, page)
      break
    }
    case 'renamePage': {
      record(command, ['type', 'id', 'name'])
      const source = pageIndex(pages, command.id)
      if (pages[source].name === command.name) return doc
      const names = new Set(pages.filter((_, i) => i !== source).map((page) => page.name.trim()))
      registerName(command.name, names)
      pages[source] = { ...pages[source], name: command.name }
      break
    }
    case 'movePage': {
      record(command, ['type', 'id', 'index'])
      const source = pageIndex(pages, command.id)
      check(Number.isInteger(command.index) && command.index >= 0 && command.index < pages.length, '页面位置越界')
      if (source === command.index) return doc
      // 页面使用最终下标，不同于节点拖放的删除前槽位。
      const [page] = pages.splice(source, 1)
      pages.splice(command.index, 0, page)
      break
    }
    case 'removePage': {
      record(command, ['type', 'id'])
      check(pages.length > 1, '至少保留一个页面')
      const source = pageIndex(pages, command.id)
      pages[source].nodes.forEach(checkTreeUnlocked)
      checkUnusedSources(doc, pages[source].nodes)
      pages.splice(source, 1)
      const href = '#' + command.id
      for (const [i, page] of pages.entries()) {
        const nodes = updateTriggers(page.nodes, (node) => {
          if (node.href !== href)
            return removeSteps(node, (step) => step.action === 'navigate' && step.target === command.id)
          const next = { ...node }
          delete next.href
          return next
        })
        if (nodes !== page.nodes) pages[i] = { ...page, nodes }
      }
      break
    }
    default: {
      const page = pages[current]
      const nodes = edit(doc, page.nodes, command, getIndex, scope)
      if (nodes === page.nodes) return doc
      pages[current] = { ...page, nodes }
    }
  }
  // 普通输入与三端样式变更不改变引用关系；批量命令只校验最终快照。
  const affectsReferences =
    command.type === 'patch'
      ? 'steps' in command.patch ||
        'toggleTarget' in command.patch ||
        'reusable' in command.patch ||
        'allowNested' in command.patch ||
        'componentProps' in command.patch ||
        'tokenRefs' in command.patch ||
        'variantId' in command.patch ||
        'variants' in command.patch
      : command.type !== 'renamePage' && command.type !== 'movePage'
  if (scope !== 'deferred' && affectsReferences) validateReferences(pages, doc.styleTokens)
  return { ...doc, pages }
}

function sameTree(a: DesignNode[], b: DesignNode[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((node, i) => {
        const other = b[i]
        return (
          node === other ||
          (node.id === other.id &&
            node.kind === other.kind &&
            sameContent(node, other) &&
            sameTree(node.children, other.children))
        )
      }))
  )
}

function sameDesign(a: DesignDoc, b: DesignDoc) {
  if (
    a.pages.length !== b.pages.length ||
    !sameBreakpoints(a.breakpoints, b.breakpoints) ||
    !samePresentation(a.presentation, b.presentation) ||
    (a.collections !== b.collections && JSON.stringify(a.collections) !== JSON.stringify(b.collections)) ||
    !sameVariables(a.variables, b.variables) ||
    !sameRecords(a.styleTokens ?? [], b.styleTokens ?? []) ||
    !sameThemes(a.styleThemes, b.styleThemes) ||
    !sameMedia(a.media, b.media)
  )
    return false
  return a.pages.every((page, i) => {
    const other = b.pages[i]
    return (
      page === other || (page.id === other.id && page.name === other.name && sameTree(page.nodes, other.nodes))
    )
  })
}

const historyLimit = 100

// 主题是一次跨页编辑，不是可序列化的外部命令。只接受当前快照中的图层，
// 避免逐页提交产生中间状态，或者把旧预览的绑定写回已修改的项目。
export interface ProjectStyleEdit {
  type: 'projectStyles'
  presentation?: Presentation
  base: DesignDoc
  tokens: StyleToken[]
  bindings: ReadonlyMap<DesignNode, TokenRef[]>
}

export function applyProjectStyles(doc: DesignDoc, edit: ProjectStyleEdit) {
  check(edit.base === doc, '项目已更新，请重新预览主题')
  let draft = applyToSnapshot(doc, doc.pages[0].id, { type: 'styleTokens', styleTokens: edit.tokens })
  if (edit.presentation !== undefined) {
    validatePresentation(edit.presentation)
    if (!samePresentation(doc.presentation, edit.presentation)) {
      draft = { ...draft }
      if (samePresentation(edit.presentation)) delete draft.presentation
      else draft.presentation = { ...edit.presentation }
    }
  }
  if (!edit.bindings.size) return draft
  let applied = 0
  function update(nodes: DesignNode[]): DesignNode[] {
    let changed: DesignNode[] | undefined
    nodes.forEach((node, index) => {
      if (node.locked) return
      const refs = edit.bindings.get(node)
      const next = refs ? patched(node, { tokenRefs: refs }, 'deferred') : node
      if (refs) applied++
      const children = update(next.children)
      if (next === node && children === node.children) return
      changed ??= nodes.slice()
      changed[index] = children === node.children ? next : { ...next, children }
    })
    return changed ?? nodes
  }
  const pages = doc.pages.map((page) => {
    const nodes = update(page.nodes)
    return nodes === page.nodes ? page : { ...page, nodes }
  })
  check(applied === edit.bindings.size, '主题包含已锁定或不存在的图层')
  if (pages.every((page, i) => page === doc.pages[i])) return draft
  const result = { ...draft, pages }
  validateDesign(result)
  return result
}

export function createHistory(doc: DesignDoc) {
  validateDesign(doc)
  const past: DesignDoc[] = []
  const future: DesignDoc[] = []
  let group: { pageId: string; key: string } | undefined

  return {
    get doc() {
      return doc
    },
    get canUndo() {
      return past.length > 0
    },
    get canRedo() {
      return future.length > 0
    },
    endGroup() {
      group = undefined
    },

    dispatch(pageId: string, command: Command | ProjectStyleEdit, mergeKey?: string): void {
      const next = command.type === 'projectStyles' ? applyProjectStyles(doc, command) : applyToSnapshot(doc, pageId, command)
      if (next === doc) return
      // 只有通过校验的有效变化才可截断重做栈或合并到上一步。
      const merge = group && group.pageId === pageId && group.key === mergeKey
      if (!merge) {
        past.push(doc)
        if (past.length > historyLimit) past.shift()
      }
      future.length = 0
      group = mergeKey === undefined ? undefined : { pageId, key: mergeKey }
      const before = past[past.length - 1]
      if (merge && sameDesign(next, before)) {
        doc = past.pop()!
        group = undefined
      } else {
        doc = next
      }
    },

    undo(): void {
      const previous = past.pop()
      if (!previous) return
      future.push(doc)
      doc = previous
      group = undefined
    },

    redo(): void {
      const next = future.pop()
      if (!next) return
      past.push(doc)
      doc = next
      group = undefined
    },
  }
}
