import { copyStyle, corners, isHexColor } from './appearance'
import { deviceStyle, labels } from './canvasStyle'
import { gridTrackKeys } from './model'
import { applyCommand } from './engine'
import type { Command, DesignDoc, DesignNode, DesignPage, Device, NodeStyle } from './model'

// 依次为浅色画布、标题墨色和主按钮。色板与草拟共用，避免预览色与实际写入脱节。
export const stylePalettes = [
  { key: 'clean', label: '清新', colors: ['#f0f8f6', '#113932', '#087465'] },
  { key: 'warm', label: '暖调', colors: ['#fff6ed', '#48271e', '#ab412d'] },
  { key: 'bold', label: '鲜明', colors: ['#f2f4ff', '#151d42', '#3046cf'] },
] as const
type Preset = (typeof stylePalettes)[number]['key']
const limit = 24
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } as const
const fields = {
  background: color,
  color,
  radius: { type: 'integer', minimum: 0, maximum: 32 },
  shadow: { type: 'string', enum: ['none', 'sm', 'md'] },
  gap: { type: 'integer', minimum: 0, maximum: 48 },
  columns: { type: 'integer', minimum: 1, maximum: 4 },
  padding: { type: 'integer', minimum: 0, maximum: 64 },
  fontSize: { type: 'integer', minimum: 12, maximum: 64 },
  weight: { type: 'integer', enum: [400, 500, 600, 700] },
  lineHeight: { type: 'number', minimum: 1.15, maximum: 2 },
  fontFamily: { type: 'string', enum: ['sans', 'serif'] },
  textAlign: { type: 'string', enum: ['left', 'center', 'right'] },
} as const
type Field = keyof typeof fields
type Style = Pick<NodeStyle, Field>
const names: Record<Field, string> = {
  background: '背景',
  color: '颜色',
  radius: '圆角',
  shadow: '阴影',
  gap: '间距',
  columns: '网格列数',
  padding: '内边距',
  fontSize: '字号',
  weight: '字重',
  lineHeight: '行高',
  fontFamily: '字体',
  textAlign: '对齐',
}
const values: Record<string, string> = {
  none: '无',
  sm: '轻柔',
  md: '中等',
  sans: '无衬线',
  serif: '衬线',
  mono: '等宽',
  kai: '楷体',
  fangsong: '仿宋',
  left: '居左',
  center: '居中',
  right: '居右',
}

export const styleSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['styles'],
  properties: {
    styles: {
      type: 'array',
      maxItems: limit,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'style'],
        properties: {
          key: { type: 'string', enum: Array.from({ length: limit }, (_, i) => 'L' + (i + 1)) },
          style: { type: 'object', additionalProperties: false, minProperties: 1, properties: fields },
        },
      },
    },
  },
}

interface Layer {
  key: string
  label: string
  kind: DesignNode['kind']
  depth: number
  tone: 'dark' | 'light' | 'unknown'
  maxColumns?: number
  current: Style
  allowed: readonly Field[]
}
export interface StyleTargets {
  device: Device
  layers: Layer[]
  skipped: number
  truncated: boolean
  notice: string
}
export interface StyleRow {
  key: string
  label: string
  before: string
  after: string
  style: Style
}

// 真实节点只保留在当前审阅会话中。冻结公开快照和审阅行，Vue ref 也能保留行身份。
interface Scope {
  page: DesignPage
  selection: string[]
  nodes: DesignNode[]
  snapshot: string
  reviewed: WeakSet<StyleRow>
  privateTerms?: string[]
}
const scopes = new WeakMap<StyleTargets, Scope>()
const typography: Field[] = ['color', 'fontSize', 'weight', 'lineHeight', 'fontFamily', 'textAlign']
const surface: Field[] = ['background', 'radius', 'shadow', 'padding']
const candidates: Record<DesignNode['kind'], Field[]> = {
  section: [...surface, 'gap', 'columns'],
  heading: typography,
  text: typography,
  button: [...surface, ...typography],
  image: ['radius', 'shadow'],
  divider: ['color'],
  form: [...surface, 'gap'],
  widget: surface,
  booking: surface,
  instance: [],
}

function editable(node: DesignNode, style: NodeStyle, constrained: boolean, device: Device) {
  if (node.textRuns?.length) return []
  const bound = new Set<string>(node.tokenRefs?.map((ref) => ref.field))
  const rigid = constrained || style.freeLayout || style.heightMode === 'fixed' || style.position === 'absolute'
  return candidates[node.kind].filter((field) => {
    if (bound.has(field)) return false
    if (field === 'background') return !style.backgroundImage && !style.gradientEnd
    if (field === 'shadow') return !style.shadows?.length
    if (field === 'radius') return !corners.some((corner) => bound.has(corner) || style[corner] !== undefined)
    if (field === 'columns') {
      // 只允许改常规流；跨行、定宽或自定义轨道需要设计者手动处理。
      return !rigid && node.children.length > 1 && !gridTrackKeys.some((key) => style[key] !== undefined) &&
        node.children.every((child) => {
          const item = deviceStyle(child, device)
          return !(child.locked || child.hidden || item.position === 'absolute' || item.widthMode === 'fixed' ||
            item.columnSpan || item.rowSpan)
        })
    }
    if (field === 'gap') return !rigid && style.rowGap === undefined && style.columnGap === undefined
    if (field === 'padding')
      return (
        !rigid &&
        style.widthMode !== 'fixed' &&
        [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].every(
          (v) => v === undefined,
        )
      )
    if (field === 'color') return true
    return !rigid
  })
}

const defaults: Partial<Record<DesignNode['kind'], Style>> = {
  heading: { fontSize: 32, weight: 700, lineHeight: 1.25 },
  button: {
    background: '#1d293d',
    color: '#ffffff',
    radius: 6,
    fontSize: 15,
    weight: 600,
    lineHeight: 1.4,
    textAlign: 'center',
  },
  divider: { color: '#d1d8e3' },
  form: { gap: 16 },
}
const baseText: Style = {
  color: '#171e2d',
  fontSize: 16,
  weight: 400,
  lineHeight: 1.6,
  textAlign: 'left',
  fontFamily: 'sans',
}

function toneOf(node: DesignNode, style: NodeStyle, inherited: Layer['tone']): Layer['tone'] {
  if (style.backgroundImage || style.gradientEnd || node.tokenRefs?.some((ref) => ref.field === 'background'))
    return 'unknown'
  if (!isHexColor(style.background)) return inherited
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(style.background!.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 ? 'dark' : 'light'
}

export function styleTargets(page: DesignPage, selection: readonly string[], device: Device): StyleTargets {
  const wanted = new Set(selection)
  const layers: Layer[] = []
  const nodes: DesignNode[] = []
  let skipped = 0
  let truncated = false
  function visit(
    node: DesignNode,
    inside: boolean,
    blocked: boolean,
    depth: number,
    inherited: Style,
    tone: Layer['tone'],
    constrained: boolean,
  ) {
    const include = inside || wanted.has(node.id)
    if (!include && !node.children.length) return
    const protectedTree = !!(
      blocked ||
      node.locked ||
      node.hidden ||
      node.reusable ||
      node.kind === 'instance' ||
      node.sourceId
    )
    const style = deviceStyle(node, device)
    const backdrop = toneOf(node, style, tone)
    const text = { ...inherited }
    if (style.backgroundImage) text.color = '#ffffff'
    for (const key of typography) {
      if (style[key] !== undefined) Object.assign(text, { [key]: style[key] })
      if (node.tokenRefs?.some((ref) => ref.field === key)) delete text[key]
    }
    if (include) {
      const allowed = protectedTree ? [] : editable(node, style, constrained, device)
      if (!allowed.length) skipped++
      else if (layers.length === limit) {
        skipped++
        truncated = true
      } else {
        const effective = {
          radius: 0,
          shadow: 'none',
          gap: 0,
          padding: 0,
          ...text,
          ...defaults[node.kind],
          ...style,
        }
        const current: Style = {}
        for (const key of allowed) {
          const value = effective[key]
          if (value !== undefined) Object.assign(current, { [key]: value })
        }
        const key = 'L' + (layers.length + 1)
        const localName = node.name?.trim() || node.text.trim()
        const label =
          labels[node.kind] + (localName ? ' · ' + [...localName.slice(0, 72)].slice(0, 36).join('') : '')
        layers.push(
          Object.freeze({
            key,
            label: key + ' · ' + label,
            kind: node.kind,
            depth,
            ...(allowed.includes('columns') ? {
              maxColumns: node.children.every((n) => n.kind === node.children[0].kind)
                ? Math.min(node.children.length, maximum('columns', device)) : 1,
            } : {}),
            tone: node.kind === 'button' ? tone : backdrop,
            current: Object.freeze(current),
            allowed: Object.freeze(allowed),
          }),
        )
        nodes.push(node)
      }
    }
    if (node.kind === 'section') {
      for (const child of node.children)
        visit(
          child,
          include,
          protectedTree,
          depth + 1,
          text,
          backdrop,
          !!(constrained || style.freeLayout || style.heightMode === 'fixed'),
        )
    }
  }
  if (wanted.size && ['desktop', 'tablet', 'mobile'].includes(device))
    for (const node of page.nodes) visit(node, false, false, 0, baseText, 'light', false)

  const notice = truncated
    ? `本次仅处理前 ${limit} 个可改图层，另有 ${skipped} 层未纳入。`
    : skipped
      ? `已跳过 ${skipped} 个受保护或不适用的图层。`
      : ''
  Object.freeze(layers)
  const targets = Object.freeze({ device, layers, skipped, truncated, notice })
  const snapshot = JSON.stringify([
    page.id,
    targets,
    nodes.map((n) => [n.id, n.text, n.style, n.tablet, n.mobile, n.tokenRefs]),
  ])
  scopes.set(targets, { page, selection: [...wanted], nodes, snapshot, reviewed: new WeakSet() })
  return targets
}

function scopeOf(targets: StyleTargets) {
  const scope = scopes.get(targets)
  if (!scope || !targets.layers.length) throw Error('请先选择可改版的图层')
  return scope
}

// 只用本地快照检查指令，页面内容、素材和引用本身不能成为请求上下文。
function privateTerms(page: DesignPage) {
  const terms = new Set<string>()
  function collect(value: unknown) {
    if (typeof value === 'string') {
      const term = value.normalize('NFKC').toLowerCase().trim()
      if (term && term !== '#' && term.length <= 600) terms.add(term)
    } else if (Array.isArray(value)) value.forEach(collect)
    else if (record(value)) Object.values(value).forEach(collect)
  }
  function visit(node: DesignNode) {
    collect([
      node.id,
      node.name,
      node.text,
      node.asset,
      node.href,
      node.sourceId,
      node.customText,
      node.toggleTarget,
      node.textOverrides,
      node.tokenRefs?.map((ref) => ref.tokenId),
      node.variantId,
      node.variants?.map((v) => [v.id, v.name]),
      node.componentProps,
      node.propValues,
      node.style.backgroundImage,
      node.mobile?.backgroundImage,
      node.tablet?.backgroundImage,
      node.steps?.map((step) => [step.target, step.condition?.sectionId]),
      node.widget?.items,
      node.widget?.dataset?.label,
      node.widget?.dataset?.value,
      node.form?.records?.name,
      node.form?.fields.map((field) => [field.id, field.label]),
      node.form?.submit,
      node.form?.success,
    ])
    node.children.forEach(visit)
  }
  collect([page.id, page.name])
  page.nodes.forEach(visit)
  return [...terms]
}

const unsafeInput =
  /[<>{}@\\\p{Cc}\p{Cf}\p{Cs}]|(?:https?|ftp|file|blob|data|mailto|tel|javascript|vbscript):|\/\/|www\.|[a-z0-9-]+\.[a-z]{2,}\b|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:alert|eval|fetch|prompt|confirm)\(/u
const privateInput =
  /电话|手机号码?|微信|邮箱|联系方式|身份证|密码|密钥|(?:地址|口令|令牌|手机|api[-_]?key|password|token|secret|qq)[:=]|(?:sk|ghp)[_-][a-z0-9_-]{8,}|[a-f\d]{8}-[a-f\d]{4}-/

export function validStyleInstruction(targets: StyleTargets, instruction: string): boolean {
  const scope = scopes.get(targets)
  if (
    !scope ||
    !targets.layers.length ||
    typeof instruction !== 'string' ||
    !instruction.trim() ||
    instruction.length > 600
  )
    return false
  const input = instruction.normalize('NFKC').toLowerCase()
  const compact = input.replace(/\r?\n|\p{Z}/gu, '')
  if (unsafeInput.test(compact) || privateInput.test(compact)) return false
  if (/\d{7}/.test(compact.replace(/#[a-f\d]{6}(?![a-f\d])/g, '').replace(/[().+-]/g, ''))) return false
  scope.privateTerms ??= privateTerms(scope.page)
  // 短英文标识只按完整词匹配，避免页面 id 为 p 时误拦 padding、px 等单位。
  const words = new Set(input.match(/[a-z0-9_]+/g))
  return !scope.privateTerms.some((term) =>
    /^[a-z0-9_]{1,3}$/.test(term) ? words.has(term) : input.includes(term),
  )
}

// 离线模式只解释有明确映射的设计偏好。
const intents = {
  紧凑: /紧凑|紧密|减少留白|密集|compact/i,
  宽松: /宽松|通透|舒展|呼吸|留白多|增加留白|loose/i,
  大字: /大字|放大|更大|易读|适老/,
  粗体: /加粗|粗体|粗一点/,
  直角: /直角|方正|无圆角/,
  圆润: /圆润|圆角|柔和/,
  无阴影: /无阴影|去掉阴影|扁平/,
  轻阴影: /轻阴影|层次感|微立体/,
  居中: /居中|中对齐/,
  左对齐: /居左|左对齐/,
  高对比: /高对比|鲜明|醒目/,
  简约: /简约|极简|简洁|清爽/,
  温暖: /温暖|暖色|暖调/,
  复古: /复古|古典|文艺/,
  商务: /商务|专业|稳重/,
  科技: /科技|未来感/,
  蓝色: /蓝色|蓝调/,
  绿色: /绿色|绿调/,
  红色: /红色|红调/,
}
function preferences(instruction: string) {
  const input = instruction.slice(0, 1000)
  return (Object.keys(intents) as (keyof typeof intents)[]).filter((intent) => intents[intent].test(input))
}

function maximum(field: Field, device: Device) {
  if (field === 'columns') return device === 'mobile' ? 1 : device === 'tablet' ? 2 : 4
  if (field === 'fontSize') return device === 'mobile' ? 36 : device === 'tablet' ? 48 : fields.fontSize.maximum
  if (field === 'padding') return device === 'mobile' ? 24 : device === 'tablet' ? 40 : fields.padding.maximum
  if (field === 'gap') return device === 'mobile' ? 24 : device === 'tablet' ? 32 : fields.gap.maximum
  const rule = fields[field]
  return 'maximum' in rule ? rule.maximum : 0
}

function valid(field: Field, value: unknown, device: Device) {
  const rule = fields[field]
  if ('pattern' in rule) return isHexColor(value)
  if ('enum' in rule) return rule.enum.some((item) => item === value)
  return (
    typeof value === 'number' &&
    value >= rule.minimum &&
    value <= maximum(field, device) &&
    (rule.type === 'number' || Number.isInteger(value))
  )
}

export function styleRequest(targets: StyleTargets, instruction: string): string {
  if (!targets.layers.length) return ''
  scopeOf(targets)
  const { device } = targets
  const layers = targets.layers.map(({ key, kind, depth, tone, current, allowed, maxColumns }) => ({
    maxColumns,
    key,
    kind,
    depth,
    tone,
    allowed,
    current: Object.fromEntries(
      allowed.filter((field) => valid(field, current[field], device)).map((field) => [field, current[field]]),
    ),
  }))
  return [
    '为所选网页图层设计协调且易读的视觉样式。只返回 JSON，如 {"styles":[{"key":"L1","style":{"background":"#f0f8f6","gap":16}}]}。',
    '每层最多一项，只写该层 allowed 中需要变化的字段。禁止添加字段、代码或链接。保持文字对比度和原有标题层级，未知底色保留文字颜色。',
    'background/color 为 #RRGGBB，shadow 为 none/sm/md，fontFamily 为 sans/serif，textAlign 为 left/center/right。',
    `整数范围：gap 0–${maximum('gap', device)}，padding 0–${maximum('padding', device)}，radius 0–32，fontSize 12–${maximum('fontSize', device)}，weight 400/500/600/700；lineHeight 为 1.15–2。`,
    '智能排版：按层级安排标题、正文和留白。仅在需要改变布局时使用 columns（整数 1 到该层 maxColumns）；不要把标题和正文分到不同列。只改当前设备。',
    '设计偏好：' +
      (validStyleInstruction(targets, instruction)
        ? instruction
        : preferences(instruction).join('、') || '简洁清晰'),
    '设备：' + device + '，图层：' + JSON.stringify(layers),
  ].join('\n')
}

const recipes = {
  clean: { body: '#375950', dark: '#112f2b', accent: '#88e5cb', radius: 8, gap: 18, padding: 32, heading: 34 },
  warm: { body: '#674638', dark: '#37241f', accent: '#ffc69d', radius: 14, gap: 20, padding: 36, heading: 36 },
  bold: { body: '#36416b', dark: '#151d42', accent: '#c4f575', radius: 4, gap: 16, padding: 28, heading: 42 },
}

export function draftStyle(targets: StyleTargets, preset: Preset, instruction = ''): string {
  scopeOf(targets)
  const palette = stylePalettes.find((item) => item.key === preset)
  if (!palette) throw Error('请选择有效的改版方案')
  const [paper, ink, primary] = palette.colors
  const recipe = recipes[preset]
  const wants = preferences(instruction)
  const compact = wants.includes('紧凑')
  const space = compact ? -4 : wants.includes('宽松') ? 4 : 0
  const mobile = targets.device === 'mobile'
  const tablet = targets.device === 'tablet'
  const radius = wants.includes('直角') ? 0 : wants.includes('圆润') ? 16 : recipe.radius
  const larger = wants.includes('大字') ? 2 : 0
  const accent = wants.includes('蓝色')
    ? '#244cc1'
    : wants.includes('绿色')
      ? '#087465'
      : wants.includes('红色')
        ? '#af303b'
        : primary
  const styles = []
  for (const layer of targets.layers) {
    const { kind, current, allowed, tone, key } = layer
    const dark = tone === 'dark'
    const next: Style = {}
    const card = kind === 'section' || kind === 'form' || kind === 'widget' || kind === 'booking'
    if (card || kind === 'button' || kind === 'image') {
      next.radius = radius
      next.shadow = wants.includes('无阴影')
        ? 'none'
        : wants.includes('轻阴影') ||
            (preset === 'bold' && kind === 'button') ||
            (preset === 'warm' && kind === 'image')
          ? 'sm'
          : 'none'
    }
    if (card) {
      // 保持深浅关系，避免只勾选容器时原有文案失去对比度；不为透明的嵌套布局额外铺底。
      if (tone !== 'unknown' && (current.background || !layer.depth)) next.background = dark ? recipe.dark : paper
      const nested = layer.depth > 0
      if (current.padding || !nested) {
        const padding = mobile ? 18 : tablet ? 24 : recipe.padding
        next.padding = Math.max(8, (nested ? Math.min(padding, mobile ? 14 : 22) : padding) + space)
      }
      if (current.gap || !nested) next.gap = (mobile ? 12 : nested ? 14 : recipe.gap) + space
    } else if (kind === 'heading' || kind === 'text') {
      const title = kind === 'heading'
      const size = current.fontSize ?? (title ? 32 : 16)
      const small = size <= 24
      if (tone !== 'unknown')
        next.color = title || wants.includes('高对比') ? (dark ? '#ffffff' : ink) : dark ? '#e3e9ee' : recipe.body
      if (title) {
        const base = small ? (mobile ? 20 : 22) : mobile ? 28 : tablet ? 32 : recipe.heading
        next.fontSize = base + larger - (compact ? 2 : 0)
        next.fontFamily = preset === 'warm' || wants.includes('复古') ? 'serif' : 'sans'
        next.lineHeight = preset === 'bold' ? 1.18 : 1.3
        next.weight = preset === 'warm' && !wants.includes('粗体') ? 600 : 700
      } else {
        next.fontSize = (size < 15 ? 14 : mobile || compact ? 15 : 16) + larger
        next.lineHeight = compact ? 1.5 : preset === 'warm' ? 1.8 : 1.65
        next.weight = wants.includes('粗体') ? 600 : (current.weight ?? 400) >= 600 ? 600 : 400
      }
      if (wants.includes('居中')) next.textAlign = 'center'
      if (wants.includes('左对齐')) next.textAlign = 'left'
    } else if (kind === 'button') {
      // 令牌或渐变固定了其中一色时，保留整对前景色和背景色。
      if (allowed.includes('color') && allowed.includes('background')) {
        next.background = dark ? recipe.accent : accent
        next.color = dark ? ink : '#ffffff'
      }
      next.padding = mobile || compact ? 12 : 14
      next.fontSize = (mobile ? 15 : 16) + larger
      next.weight = preset === 'bold' || wants.includes('粗体') ? 700 : 600
    } else if (kind === 'divider') next.color = dark ? recipe.accent : accent
    const style: Style = {}
    for (const field of allowed) {
      if (next[field] !== undefined && !same(current[field], next[field]))
        Object.assign(style, { [field]: next[field] })
    }
    if (Object.keys(style).length) styles.push({ key, style })
  }
  return JSON.stringify({ styles })
}

// 离线续改只调整能明确识别的属性，不能重新套用整套预设覆盖上一轮。
export function refineStyle(targets: StyleTargets, json: string, instruction: string) {
  if (!validStyleInstruction(targets, instruction)) throw Error('请检查修改要求')
  const previous = new Map(readStyle(json, targets).map((row) => [row.key, row.style]))
  const text = instruction.normalize('NFKC')
  const keys = new Set(text.toUpperCase().match(/L\d+/g))
  if ([...keys].some((key) => !targets.layers.some((layer) => layer.key === key)))
    throw Error('图层编号不在当前选区内')
  const wants = preferences(text)
  const exact: Style = {}
  const named = [
    ['标题', 'heading'], ['正文', 'text'], ['按钮', 'button'], ['容器', 'section'], ['图片', 'image'],
  ].filter(([label]) => text.includes(label)).map(([, kind]) => kind)
  if (/不要|不改|不动|别动|除.+以外|保持.+不变/.test(text))
    throw Error('快速草拟不处理排除条件，请直接指定需要调整的图层编号。')
  const lengths = { fontSize: '字号', gap: '间距', padding: '内边距', radius: '圆角' } as const
  for (const [name, label] of Object.entries(lengths)) {
    const field = name as keyof typeof lengths
    const pattern = new RegExp(label + '\\s*(?:设为|改为|改成|调整为|到|:)?\\s*(-?\\d+(?:\\.\\d+)?)\\s*([a-z%]*)', 'gi')
    const match = pattern.exec(text)
    if (match) {
      if (match[2] && match[2].toLowerCase() !== 'px') throw Error(label + '仅支持 px 单位')
      if (pattern.test(text)) throw Error('同一属性请分轮调整')
      const value = Number(match[1])
      if (!valid(field, value, targets.device)) throw Error(label + '超出当前断点范围')
      exact[field] = value
    }
  }
  if (wants.includes('居中')) exact.textAlign = 'center'
  if (wants.includes('左对齐')) exact.textAlign = 'left'
  if (/右对齐|居右/.test(text)) exact.textAlign = 'right'
  if (wants.includes('粗体')) exact.weight = 700
  if (wants.includes('无阴影')) exact.shadow = 'none'
  else if (wants.includes('轻阴影')) exact.shadow = 'sm'
  if (wants.includes('直角')) exact.radius = 0
  else if (wants.includes('圆润')) exact.radius ??= 16
  const spacing = wants.includes('紧凑') ? -4 : wants.includes('宽松') ? 4 : 0
  const size = wants.includes('大字') ? 2 : /缩小|小一点/.test(text) ? -2 : 0
  let changed = false
  const styles = targets.layers.flatMap(({ key, kind, current, allowed }) => {
    const style: Style = { ...previous.get(key) }
    if ((!keys.size || keys.has(key)) && (!named.length || named.includes(kind))) {
      for (const field of allowed) {
        const before = style[field] ?? current[field]
        let value = exact[field]
        const delta = field === 'fontSize' ? size : field === 'gap' || field === 'padding' ? spacing : 0
        if (value === undefined && delta && typeof before === 'number') {
          value = Math.min(maximum(field, targets.device), Math.max(field === 'fontSize' ? 12 : 0, before + delta))
        }
        if (value === undefined || same(before, value)) continue
        Object.assign(style, { [field]: value })
        changed = true
      }
    }
    return Object.keys(style).length ? [{ key, style }] : []
  })
  if (!changed) throw Error('未识别到可用的新改动，可尝试“标题居中”“字号 24”或“间距 12”。')
  return JSON.stringify({ styles })
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function describe(field: Field, value: Style[Field]) {
  const label = names[field] + ' '
  if (value === undefined) return label + (field === 'background' ? '透明' : '默认')
  if (typeof value === 'string') return label + (values[value] ?? value)
  if (field === 'columns') return label + (value || '弹性布局')
  return label + value + (field === 'weight' || field === 'lineHeight' ? '' : 'px')
}

function same(a: unknown, b: unknown) {
  return a === b || (isHexColor(a) && isHexColor(b) && a.toLowerCase() === b.toLowerCase())
}

export function readStyle(raw: string, targets: StyleTargets): StyleRow[] {
  const scope = scopeOf(targets)
  if (typeof raw !== 'string' || raw.length > 48000) throw Error('样式提案过长或格式有误')
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    throw Error('请提供包含 styles 列表的 JSON 对象')
  }
  if (
    !record(input) ||
    Object.keys(input).length !== 1 ||
    !Array.isArray(input.styles) ||
    input.styles.length > targets.layers.length
  )
    throw Error('提案格式或图层数量有误')
  const seen = new Set<string>()
  const rows: StyleRow[] = []
  let members = 1
  for (const entry of input.styles) {
    if (
      !record(entry) ||
      Object.keys(entry).length !== 2 ||
      typeof entry.key !== 'string' ||
      !record(entry.style) ||
      !Object.keys(entry.style).length
    )
      throw Error('每项仅接受 key 和非空 style')
    const layer = targets.layers.find((item) => item.key === entry.key)
    if (!layer || seen.has(layer.key)) throw Error('提案包含重复或范围外的图层')
    const { key, label, current, allowed } = layer
    seen.add(key)
    const style: Style = {}
    const before: string[] = []
    const after: string[] = []
    members += 2
    for (const [name, value] of Object.entries(entry.style)) {
      members++
      const field = name as Field
      if (!allowed.includes(field)) throw Error(key + ' 含不适用或受保护的样式字段')
      if (field === 'columns' && Number(value) > (layer.maxColumns ?? 0)) throw Error(key + ' 的列数超出可用范围')
      if (!valid(field, value, targets.device)) throw Error(key + ' 的' + names[field] + '取值无效')
      if (same(value, current[field])) continue
      Object.assign(style, { [field]: value })
      before.push(describe(field, current[field]))
      after.push(describe(field, style[field]))
    }
    if (!after.length) continue
    const row = Object.freeze({
      key,
      label,
      style: Object.freeze(style),
      before: before.join('、'),
      after: after.join('、'),
    })
    scope.reviewed.add(row)
    rows.push(row)
  }
  // 白名单内没有任何键或字符串值可含冒号；多出的成员分隔符表示 JSON.parse 覆盖了重名字段。
  if (raw.split(':').length !== members + 1) throw Error('提案中存在重复字段')
  return rows
}

export function prepareStyle(doc: DesignDoc, page: DesignPage, targets: StyleTargets, rows: readonly StyleRow[]) {
  const scope = scopeOf(targets)
  if (!rows.length || rows.length > targets.layers.length) throw Error('请选择有效的样式改动')
  const stale = '图层已变化，请重新生成样式提案'
  if (page !== scope.page || !doc.pages.includes(page)) throw Error(stale)
  const current = styleTargets(page, scope.selection, targets.device)
  const fresh = scopes.get(current)!
  if (fresh.snapshot !== scope.snapshot || fresh.nodes.some((node, i) => node !== scope.nodes[i]))
    throw Error(stale)
  const field = targets.device === 'desktop' ? 'style' : targets.device
  const seen = new Set<string>()
  const commands: Command[] = []
  for (const row of rows) {
    if (!scope.reviewed.has(row) || seen.has(row.key)) throw Error('请选择本次提案中不重复的改动')
    seen.add(row.key)
    const node = fresh.nodes[current.layers.findIndex((layer) => layer.key === row.key)]
    // 引擎替换整个断点，仅合并本端已有覆盖，保留未指定属性的继承关系。
    const next = copyStyle({ ...node[field], ...row.style })
    commands.push({ type: 'patch', id: node.id, patch: { [field]: next } })
  }
  const command: Command = { type: 'batch', commands }
  const draft = applyCommand(doc, page.id, command)
  if (draft === doc) throw Error('没有可应用的样式变化')
  return { command, draft }
}
