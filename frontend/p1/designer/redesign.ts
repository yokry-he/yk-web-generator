import { copyStyle, corners, filterFields, isHexColor } from './appearance'
import { boundStyle, deviceStyle, labels } from './canvasStyle'
import { DesignSources, projectSurface } from './designSystem'
import { contrastRatio, readableInk } from './layoutAuditDesign'
import { gridTrackKeys } from './model'
import { applyCommand } from './engine'
import {
  containsPrivateTerm, invalidSelectionRef, selectionPrivateTerms, selectionStructure, type SelectionStructure,
} from './selectionQuickAi'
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
const gapRule = { type: 'integer', minimum: 0, maximum: 48 } as const
const paddingRule = { type: 'integer', minimum: 0, maximum: 64 } as const
const sides = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const
const fields = {
  background: color,
  color,
  radius: { type: 'integer', minimum: 0, maximum: 32 },
  shadow: { type: 'string', enum: ['none', 'sm', 'md'] },
  gap: gapRule,
  rowGap: gapRule,
  columnGap: gapRule,
  columns: { type: 'integer', minimum: 1, maximum: 4 },
  padding: paddingRule,
  paddingTop: paddingRule,
  paddingRight: paddingRule,
  paddingBottom: paddingRule,
  paddingLeft: paddingRule,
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
  rowGap: '行间距',
  columnGap: '列间距',
  columns: '网格列数',
  padding: '内边距',
  paddingTop: '上内边距',
  paddingRight: '右内边距',
  paddingBottom: '下内边距',
  paddingLeft: '左内边距',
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
  structure: SelectionStructure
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
  doc?: DesignDoc
  page: DesignPage
  selection: string[]
  nodes: DesignNode[]
  snapshot: string
  reviewed: WeakSet<StyleRow>
  privateTerms?: Set<string>
}
const scopes = new WeakMap<StyleTargets, Scope>()
const typography: Field[] = ['color', 'fontSize', 'weight', 'lineHeight', 'fontFamily', 'textAlign']
const surface: Field[] = ['background', 'radius', 'shadow', 'padding']
const candidates: Record<DesignNode['kind'], Field[]> = {
  section: [...surface, ...sides, 'gap', 'rowGap', 'columnGap', 'columns'],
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

function complexBackground(style: NodeStyle) {
  return !!(style.backgroundImage || style.gradientEnd || style.overlayColor)
}

function editable(node: DesignNode, style: NodeStyle, constrained: boolean, device: Device) {
  if (node.textRuns?.length) return []
  const bound = new Set<string>(node.tokenRefs?.map((ref) => ref.field))
  const rigid = constrained || style.freeLayout || style.heightMode === 'fixed' || style.position === 'absolute'
  return candidates[node.kind].filter((field) => {
    if (bound.has(field)) return false
    if (field === 'background') return !complexBackground(style)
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
    if (field === 'rowGap' || field === 'columnGap') return !rigid && !bound.has('gap')
    if (fields[field] === paddingRule && field !== 'padding')
      return !rigid && !bound.has('padding') && style.widthMode !== 'fixed'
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
  if (complexBackground(style) || node.tokenRefs?.some((ref) => ref.field === 'background'))
    return 'unknown'
  if (!isHexColor(style.background)) return inherited
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(style.background!.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 ? 'dark' : 'light'
}

export function styleTargets(page: DesignPage, selection: readonly string[], device: Device, doc?: DesignDoc): StyleTargets {
  const wanted = new Set(selection)
  const layers: Layer[] = []
  const nodes: DesignNode[] = []
  const parents: (string | undefined)[] = []
  const structure = selectionStructure(page, device)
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
    index: number,
    parent?: DesignNode,
    parentKey?: string,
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
    let key: string | undefined
    if (include) {
      const allowed = protectedTree ? [] : editable(node, style, constrained, device)
      if (!allowed.length) skipped++
      else if (layers.length === limit) {
        skipped++
        truncated = true
      } else {
        const effective = {
          rowGap: style.gap ?? 0,
          columnGap: style.gap ?? 0,
          paddingTop: style.padding ?? 0,
          paddingRight: style.padding ?? 0,
          paddingBottom: style.padding ?? 0,
          paddingLeft: style.padding ?? 0,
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
        key = 'L' + (layers.length + 1)
        const localName = node.name?.trim() || node.text.trim()
        const label =
          labels[node.kind] + (localName ? ' · ' + [...localName.slice(0, 72)].slice(0, 36).join('') : '')
        layers.push(
          Object.freeze({
            key,
            label: key + ' · ' + label,
            kind: node.kind,
            depth,
            structure: structure(node, index, parent, parentKey, constrained),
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
        parents.push(parent?.id)
      }
    }
    if (node.kind === 'section') {
      for (const [i, child] of node.children.entries())
        visit(
          child,
          include,
          protectedTree,
          depth + 1,
          text,
          backdrop,
          !!(constrained || style.freeLayout || style.heightMode === 'fixed'),
          i, node, key,
        )
    }
  }
  if (wanted.size && (!doc || doc.pages.includes(page)) && ['desktop', 'tablet', 'mobile'].includes(device))
    for (const [i, node] of page.nodes.entries()) visit(node, false, false, 0, baseText, 'light', false, i)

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
    parents,
    nodes.map((n) => [n.id, n.text, n.style, n.tablet, n.mobile, n.tokenRefs]),
  ])
  scopes.set(targets, { doc, page, selection: [...wanted], nodes, snapshot, reviewed: new WeakSet() })
  return targets
}

function scopeOf(targets: StyleTargets) {
  const scope = scopes.get(targets)
  if (!scope || !targets.layers.length) throw Error('请先选择可改版的图层')
  return scope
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
  if (invalidSelectionRef(input, targets.layers)) return false
  const compact = input.replace(/\r?\n|\p{Z}/gu, '')
  if (unsafeInput.test(compact) || privateInput.test(compact)) return false
  if (/\d{7}/.test(compact.replace(/#[a-f\d]{6}(?![a-f\d])/g, '').replace(/[().+-]/g, ''))) return false
  scope.privateTerms ??= selectionPrivateTerms(scope.doc?.pages ?? [scope.page], scope.doc)
  return !containsPrivateTerm(input, scope.privateTerms)
}

// 离线模式只解释有明确映射的设计偏好。
const intents = {
  紧凑: /紧凑|紧密|减少留白|密集|compact/i,
  宽松: /宽松|通透|舒展|呼吸|留白多|增加留白|loose/i,
  大字: /大字|放大|增大|更大|大一点|易读|适老/,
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
  if (fields[field] === paddingRule) return device === 'mobile' ? 24 : device === 'tablet' ? 40 : fields.padding.maximum
  if (fields[field] === gapRule) return device === 'mobile' ? 24 : device === 'tablet' ? 32 : fields.gap.maximum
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
  const layers = targets.layers.map(({ key, kind, depth, tone, current, allowed, maxColumns, structure }) => ({
    maxColumns,
    key,
    kind,
    depth,
    ...structure,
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
    '精调时 rowGap/columnGap 与 gap 同范围且互斥，paddingTop/Right/Bottom/Left 与 padding 同范围且互斥。仅改要求指定的方向。',
    '续改的增减基于上一版数值；省略对象时仅调整上一版涉及的图层。指定容器内的对象只匹配其后代。恢复某属性时删除对应提案字段，保留其余改动。',
    '范围：仅可修改所列 L 编号的 allowed 字段。parent 为直接父级，null 为页根，G 编号仅作只读参照。order 为同级序号，siblings 为同级总数。遵守布局约束，不返回结构信息。' +
      (targets.truncated ? '范围已截断，不要补全其他层。' : ''),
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

// 仅供本机配色：从真实祖先解析底色，不把范围外的颜色或令牌加入模型请求。
// 合成效果跳过整组；图片上的文字不推测底色，但独立实色按钮仍能成对试色。
function paletteSamples(targets: StyleTargets) {
  const { doc, page, nodes } = scopeOf(targets)
  const sources = new DesignSources(doc?.styleTokens)
  const byNode = new Map(nodes.map((node, i) => [node, targets.layers[i]]))
  const samples: { layer: Layer; paper?: string }[] = []
  function visit(node: DesignNode, inherited?: string) {
    const layer = byNode.get(node)
    if (!layer && !node.children.length) return
    const style = boundStyle(node, targets.device, sources)
    if ((style.opacity ?? 100) !== 100 || (style.mask && style.mask !== 'none') ||
      (style.blendMode && style.blendMode !== 'normal') || style.blur ||
      filterFields.some((key) => style[key] !== undefined)) return
    const complex = complexBackground(style) || style.shadows?.some((item) => item.inset)
    const paper = complex ? undefined : style.background || inherited
    if (layer?.allowed.includes('color')) {
      if (layer.kind === 'button') {
        // 状态色可能只覆盖前景或底色之一，避免改动常态后破坏其余状态。
        if (!complex && layer.allowed.includes('background') && !style.hoverBackground && !style.hoverColor &&
          !style.selectedBackground && !style.selectedColor && !style.disabledBackground && !style.disabledColor)
          samples.push({ layer, paper: inherited })
      } else if (isHexColor(paper)) samples.push({ layer, paper })
    }
    for (const child of node.children) visit(child, paper)
  }
  const base = projectSurface(sources)?.['--yk-theme-bg'] ?? '#ffffff'
  for (const root of page.nodes) visit(root, base)
  return samples
}

export function paletteDrafts(targets: StyleTargets) {
  const samples = paletteSamples(targets)
  return stylePalettes.map(({ key, label, colors: [light, ink, primary] }) => {
    const recipe = recipes[key]
    const styles = samples.map(({ layer, paper }) => {
      const dark = paper ? contrastRatio('#ffffff', paper) > contrastRatio('#000000', paper) : layer.tone === 'dark'
      const accent = dark ? recipe.accent : primary
      if (layer.kind === 'button') {
        const text = dark ? ink : '#ffffff'
        return { key: layer.key, style: { background: accent, color: readableInk(text, accent, 4.5) ?? text } }
      }
      const text = layer.kind === 'divider' ? accent : layer.kind === 'heading'
        ? dark ? recipe.accent : ink : dark ? light : recipe.body
      return { key: layer.key, style: { color: readableInk(text, paper!, 4.5) ?? text } }
    })
    return { title: label, styles }
  })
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

const localColors: Record<string, string> = {
  蓝色: '#244cc1', 绿色: '#087465', 墨绿: '#105447', 红色: '#af303b', 黑色: '#171e2d', 白色: '#ffffff',
}

// 首轮和续改共用同一套字段白名单。每句独立绑定目标，避免把标题的字号套给后一句的按钮。
export function preciseStyle(targets: StyleTargets, instruction: string, json = '{"styles":[]}') {
  const text = instruction.normalize('NFKC').trim()
  if (invalidSelectionRef(text, targets.layers)) throw Error('图层编号不在当前选区内')
  if (!text || text.length > 600) throw Error('请填写 1 至 600 字的改版要求')
  const devices = { desktop: '桌面', tablet: '平板', mobile: '手机' }
  if (Object.values(devices).some((name) => text.includes(name) && name !== devices[targets.device]))
    throw Error('请先选择要求对应的样式断点')
  if (/不要|不改|不动|别动|除.+以外|保持.+不变/.test(text))
    throw Error('快速草拟不处理排除条件，请直接指定需要调整的图层编号。')
  const clauses = text.replace(/[,;]\s*(?:其他|其余)(?:保持)?不变[。]?$/, '')
    .split(/[;。\n]+|,\s*(?=(?:再|并|只|仅)?(?:把|将|让|改)?(?:第|标题|正文|按钮|容器|图片|区块|卡片|表单|预约|组件|分隔线|L\d+))/i)
    .map((part) => part.trim()).filter(Boolean)
  if (!clauses.length || clauses.length > 12) throw Error('请每次填写 1 至 12 条要求')
  const previous = new Map(readStyle(json, targets).map((row) => [row.key, row.style]))
  // 每轮开始时固定缺省范围，避免后句意外扩散到同类兄弟图层。
  const priorKeys = new Set(previous.keys())
  let papers: Map<string, string | undefined> | undefined
  function samples() {
    return papers ??= new Map(paletteSamples(targets).map(({ layer, paper }) => [layer.key, paper]))
  }
  let changed = false
  for (const [i, clause] of clauses.entries()) {
    try {
      if (applyIntent(targets, previous, clause, samples, priorKeys)) changed = true
    } catch (e) {
      throw Error('第 ' + (i + 1) + ' 条：' + (e instanceof Error ? e.message : '无法识别改动'))
    }
  }
  if (!changed) throw Error('提案与当前设计相同')
  const raw = JSON.stringify({ styles: targets.layers.flatMap(({ key }) => {
    const style = previous.get(key)
    return style ? [{ key, style }] : []
  }) })
  readStyle(raw, targets)
  return raw
}

export function refineStyle(targets: StyleTargets, json: string, instruction: string) {
  if (typeof instruction === 'string' && invalidSelectionRef(instruction, targets.layers))
    throw Error('图层编号不在当前选区内')
  if (!validStyleInstruction(targets, instruction)) throw Error('请检查修改要求')
  if (/(字号|圆角|行高)[^;；。\n]*[,，][^;；。\n]*\1/.test(instruction))
    throw Error('同一属性请分轮调整，或用分号分开对象')
  return preciseStyle(targets, instruction, json)
}

const objects: Record<string, Layer['kind']> = {
  标题: 'heading', 正文: 'text', 按钮: 'button', 容器: 'section', 区块: 'section', 卡片: 'section',
  图片: 'image', 表单: 'form', 预约: 'booking', 组件: 'widget', 分隔线: 'divider',
}
const lengths: Record<string, Field[]> = {
  字号: ['fontSize'], 字体大小: ['fontSize'], 行高: ['lineHeight'], 字重: ['weight'], 圆角: ['radius'],
  间距: ['gap'], 间隔: ['gap'], 行间距: ['rowGap'], 列间距: ['columnGap'], 内边距: ['padding'], 内距: ['padding'],
  上内边距: ['paddingTop'], 下内边距: ['paddingBottom'], 左内边距: ['paddingLeft'], 右内边距: ['paddingRight'],
  上下内边距: ['paddingTop', 'paddingBottom'], 左右内边距: ['paddingLeft', 'paddingRight'],
  水平内边距: ['paddingLeft', 'paddingRight'], 垂直内边距: ['paddingTop', 'paddingBottom'],
}
const restoreFields = new Map<string, Field[]>([
  ...Object.entries(lengths), ['对齐', ['textAlign']], ['配色', ['color', 'background']], ['阴影', ['shadow']],
])
const numerals: Record<string, number> = { 单: 1, 一: 1, 双: 2, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5 }
const numeral = (text: string) => numerals[text] ?? Number(text)
const measureNames = Object.keys(lengths).join('|')
const measure = new RegExp('^(' + measureNames +
  ')(?:设为|设置为|改为|改成|调整为|设成|调到|调整到|增加到|减少到|到|:|为)?' +
  '(?:再)?(增加|增大|加大|调大|放大|加|减少|减小|调小|缩小|减|[+-])?(\\d+(?:\\.\\d+)?)([a-z%]+|像素)?', 'i')
const nudge = new RegExp('^(' + measureNames + ')(?:再|稍微|更)?(?:调|加|增|减|放|缩)?(大|小|高|低|宽|窄)(?:一点|一些)')

// 从句首逐项消费，无法解释的尾句也拒绝，避免将“间距增大”泛化为整组放大字号。
function applyIntent(
  targets: StyleTargets, previous: Map<string, Style>, clause: string, samples: () => Map<string, string | undefined>,
  priorKeys: ReadonlySet<string>,
) {
  let text = clause.replace(/\s+/g, '').replace(/^(?:桌面|手机|平板)(?:端)?/, '')
    .replace(/^(?:再|并|只|仅)?(?:把|将|给|让|调整|修改|改(?!成|为))?/, '')
  const all = /^(?:所有|全部)/.test(text)
  text = text.replace(/^(?:所有|全部)/, '')
  let layers = targets.layers
  const ids = text.match(/^L\d+(?:(?:至|到|[-~])L\d+|(?:[、和与及,]L\d+)*)/i)?.[0]
  let inside = false
  if (ids) {
    const endpoints = ids.toUpperCase().match(/L\d+/g)!
    const keys = new Set(endpoints)
    if (/[至到~-]/.test(ids)) {
      const [start, end] = endpoints.map((key) => targets.layers.findIndex((layer) => layer.key === key))
      if (start < 0 || end < start) throw Error('请按图层顺序指定编号范围')
      for (const layer of targets.layers.slice(start, end + 1)) keys.add(layer.key)
    }
    layers = layers.filter((layer) => keys.has(layer.key))
    if (layers.length !== keys.size) throw Error('图层编号不在当前选区内')
    text = text.slice(ids.length)
    const within = text.match(/^(?:容器)?(?:内|里|下)(?:的)?(?=第|标题|正文|按钮|容器|图片|区块|卡片|表单|预约|组件|分隔线)/)
    if (within) {
      if (layers.some((layer) => layer.kind !== 'section')) throw Error('请指定容器编号')
      inside = true
      // 图层按父先子后的画布顺序编号，只沿可见的匿名父链向下走。
      layers = targets.layers.filter(({ key, structure }) => {
        if (!structure.parent || !keys.has(structure.parent)) return false
        keys.add(key)
        return true
      })
      text = text.slice(within[0].length)
    }
  }
  const kind = text.match(/^(?:第([一二两三四]|\d+)(?:个|层|张)?)?(标题|正文|按钮|容器|图片|区块|卡片|表单|预约|组件|分隔线)/)
  if (kind) {
    layers = layers.filter((layer) => layer.kind === objects[kind[2]])
    if (kind[1]) {
      const order = numeral(kind[1])
      layers = layers.filter((_, i) => i + 1 === order)
    }
    text = text.slice(kind[0].length)
  }
  if (!ids && !kind && !all && priorKeys.size) layers = layers.filter(({ key }) => priorKeys.has(key))
  if (!layers.length) throw Error('当前范围没有匹配的可编辑图层')
  text = text.replace(/^(?:的|再)/, '')
  const restore = text.match(/^(?:恢复|还原|撤销)(.+?)(?:到原稿|为原稿)?$/)
  if (restore) {
    const fields = restoreFields.get(restore[1])
    if (!fields && restore[1] !== '原稿') throw Error('请指定要恢复的属性或原稿')
    let restored = false
    for (const { key } of layers) {
      const style = { ...previous.get(key) }
      for (const field of fields ?? Object.keys(style) as Field[]) {
        if (!Object.hasOwn(style, field)) continue
        delete style[field]
        restored = true
      }
      if (Object.keys(style).length) previous.set(key, style)
      else previous.delete(key)
    }
    if (!restored) throw Error('上一版没有对应改动')
    return true
  }
  if (layers.every(({ kind }) => kind === 'heading' || kind === 'text')) {
    text = text.replace(/^(?:改为|改成|调到|设为)(?=\d+(?:px|像素))/i, '字号')
      .replace(/^(?=(?:放大|缩小|增大|调大|调小|加|减|大|小)\d)/, '字号')
      .replace(/^字号(大|小)(?=\d)/, (_, op) => op === '大' ? '字号加' : '字号减')
  }
  const requested = new Map<Field, (layer: Layer) => Style[Field]>()
  function add(field: Field, value: Style[Field], relative = false) {
    if (requested.has(field)) throw Error(names[field] + '重复，请分轮调整')
    requested.set(field, (layer) => {
      const before = previous.get(layer.key)?.[field] ?? layer.current[field]
      if (relative && typeof before !== 'number') throw Error(layer.key + ' 未确定原值，请直接指定' + names[field])
      const next = relative && typeof before === 'number' && typeof value === 'number'
        ? Number((before + value).toFixed(4)) : value
      if (!valid(field, next, targets.device)) throw Error(layer.key + ' 的' + names[field] + '超出当前断点范围')
      return next
    })
  }
  let paint: { color: string; role: string } | undefined
  while (text) {
    text = text.replace(/^[,、的并再且和]+/, '').replace(/^(?:设为|改成|改为|调整为|单独|设置为|:)/, '')
    const length = text.match(measure)
    const adjustment = text.match(nudge)
    const columns = text.match(/^(?:网格|分成|分为)?([单双一二两三四五]|\d+)列(?:网格|布局)?/)
    const color = text.match(/^(文字颜色|字体颜色|文本颜色|前景色?|字色|颜色|背景色?|底色)?(?:改成|改为|设为|调整为|为|:)?(#[0-9a-f]{6}|蓝色|绿色|墨绿|红色|黑色|白色)/i)
    const keyword = text.match(/^(无衬线|衬线|加粗|粗体|居中|中对齐|居左|居右|左对齐|右对齐|直角|方正|无圆角|去掉圆角|圆润|去掉阴影|去除阴影|无阴影|轻阴影|中等阴影|紧凑|宽松|舒展|增加留白|减少留白|放大|缩小|大一点|小一点|增大|调大|调小|更大|圆角)/)
    if (length) {
      const [, label, op, raw, unit] = length
      if (unit && (label === '行高' || label === '字重')) throw Error(label + '不带单位')
      if (unit && !/^(px|像素)$/i.test(unit)) throw Error(label + '仅支持 px 单位')
      const sign = op && /减|小|-/.test(op) ? -1 : 1
      for (const field of lengths[label]) add(field, sign * Number(raw), !!op)
      text = text.slice(length[0].length)
    } else if (adjustment) {
      const sign = /小|低|窄/.test(adjustment[2]) ? -1 : 1
      for (const field of lengths[adjustment[1]]) {
        const delta = field === 'weight' ? 100 : field === 'lineHeight' ? 0.1 :
          field === 'fontSize' || field === 'radius' ? 2 : 4
        add(field, sign * delta, true)
      }
      text = text.slice(adjustment[0].length)
    } else if (columns) {
      add('columns', numeral(columns[1]))
      text = text.slice(columns[0].length)
    } else if (color) {
      if (paint) throw Error('请分轮调整颜色')
      paint = { role: color[1] ?? '', color: localColors[color[2]] ?? color[2] }
      text = text.slice(color[0].length)
    } else if (keyword) {
      const word = keyword[0]
      if (/衬线/.test(word)) add('fontFamily', word === '无衬线' ? 'sans' : 'serif')
      else if (/粗/.test(word)) add('weight', 700)
      else if (/居|对齐/.test(word)) add('textAlign', /右/.test(word) ? 'right' : /左/.test(word) ? 'left' : 'center')
      else if (/角|方正|圆润/.test(word)) add('radius', /^(圆角|圆润)$/.test(word) ? 16 : 0)
      else if (/阴影/.test(word)) add('shadow', word === '轻阴影' ? 'sm' : word === '中等阴影' ? 'md' : 'none')
      else if (/紧凑|宽松|舒展|留白/.test(word)) {
        for (const field of ['gap', 'padding'] as const)
          if (layers.some((layer) => layer.allowed.includes(field))) add(field, /紧凑|减少/.test(word) ? -4 : 4, true)
      } else add('fontSize', /小/.test(word) ? -2 : 2, true)
      text = text.slice(word.length)
    } else throw Error('未识别到可用的新改动，请检查目标和属性，或用分号分开对象。')
  }
  if (!requested.size && !paint) throw Error('请指定要修改的属性')
  const applied = new Set<Field>()
  let changed = false
  for (const layer of layers) {
    const { key, current, allowed } = layer
    const style = { ...previous.get(key) }
    function set(field: Field, value: Style[Field]) {
      if (!allowed.includes(field)) {
        if (ids && !inside) throw Error(key + ' 不支持修改' + names[field] + '或该属性已受保护')
        return
      }
      applied.add(field)
      if (same(style[field] ?? current[field], value)) return
      Object.assign(style, { [field]: value })
      changed = true
    }
    for (const [field, resolve] of requested) {
      if (ids && !inside && !allowed.includes(field)) throw Error(key + ' 不支持修改' + names[field] + '或该属性已受保护')
      if (allowed.includes(field)) set(field, resolve(layer))
    }
    if (paint) {
      const { color, role } = paint
      if (!ids && !kind && layers.length > 1) throw Error('精确配色请指定图层或编号')
      if (layer.kind === 'button' && !/文字|字体|文本|前景|字色/.test(role) && samples().has(key)) {
        set('background', color)
        set('color', readableInk('#ffffff', color, 4.5) ?? '#ffffff')
      } else if (['heading', 'text', 'divider'].includes(layer.kind) && !/背景|底色/.test(role)) {
        const paper = samples().get(key)
        if (!paper || contrastRatio(color, paper) < (layer.kind === 'divider' ? 3 : 4.5))
          throw Error(key + ' 底色不确定、颜色受保护或对比度不足')
        set('color', color)
      } else throw Error('请指定可读的文字颜色或无绑定、无状态色的纯色按钮底色')
    }
    if (Object.keys(style).length) previous.set(key, style)
  }
  for (const field of requested.keys()) {
    if (!applied.has(field)) throw Error('未识别到可调整的' + names[field] + '，请检查目标和布局约束')
  }
  return changed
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

// 前景和背景成对取舍，避免撤掉其中一色后破坏已审阅的对比度。
function groupOf(field: Field) {
  return field === 'background' || field === 'color' ? 'palette' : field
}

export function styleParts(row: StyleRow, targets: StyleTargets) {
  const layer = targets.layers.find((item) => item.key === row.key)!
  const groups = new Map<string, Field[]>()
  for (const field of Object.keys(row.style) as Field[]) {
    const id = row.key + ':' + groupOf(field)
    groups.set(id, [...groups.get(id) ?? [], field])
  }
  return Array.from(groups, ([id, keys]) => ({
    id, name: keys.map((key) => names[key]).join('与'),
    detail: keys.map((key) => describe(key, layer.current[key]) + ' → ' +
      describe(key, row.style[key]).slice(names[key].length + 1)).join('、'),
  }))
}

export function selectedStyles(rows: StyleRow[], targets: StyleTargets, omitted: ReadonlySet<string>) {
  const styles = rows.flatMap(({ key, style }) => {
    const keep = Object.entries(style).filter(([field]) => !omitted.has(key + ':' + groupOf(field as Field)))
    return keep.length ? [{ key, style: Object.fromEntries(keep) }] : []
  })
  return readStyle(JSON.stringify({ styles }), targets)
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
    if (('gap' in entry.style && ('rowGap' in entry.style || 'columnGap' in entry.style)) ||
      ('padding' in entry.style && sides.some((side) => Object.hasOwn(entry.style!, side))))
      throw Error(key + ' 请分开调整统一值和分向间距')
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
  if ((scope.doc && doc !== scope.doc) || page !== scope.page || !doc.pages.includes(page)) throw Error(stale)
  const current = styleTargets(page, scope.selection, targets.device, scope.doc)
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
