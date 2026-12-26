import { draftStyle, paletteDrafts, readStyle, type StyleTargets, type StyleRow } from './redesign'

type Preset = Parameters<typeof draftStyle>[1]
type Style = StyleRow['style']
const directions = [
  { title: '均衡', delta: 0 },
  { title: '凝练', delta: -1 },
  { title: '舒展', delta: 1 },
]
const devices = { desktop: '桌面', tablet: '平板', mobile: '手机' }

function layoutIntent(input: string, targets: StyleTargets) {
  const prompt = input.normalize('NFKC')
  const mentioned = Object.values(devices).filter((name) => prompt.includes(name))
  if (mentioned.length && (mentioned.length !== 1 || mentioned[0] !== devices[targets.device]))
    throw Error('请先选择要求对应的样式断点，分端预览并应用。')
  if (/不改|不要|别动|仅调整|只改|不动|除.+以外|保持.+不变|L\d+|#[0-9a-f]{6}|(?:字号|行高|字重|圆角|间距|内边距)[^\d,;]{0,6}\d/i.test(prompt))
    throw Error('智能排版处理整个所选范围。请在「按要求改版」中指定需要修改的图层。')
  const columns = /单列|一列|1列/.test(prompt) ? 1 : /两列|双列|二列|2列/.test(prompt) ? 2 :
    /三列|3列/.test(prompt) ? 3 : /四列|4列/.test(prompt) ? 4 : undefined
  if (columns && !targets.layers.some((layer) => (layer.maxColumns ?? 0) >= columns))
    throw Error('该断点没有适合此列数的可编辑容器，请检查选区与布局约束。')
  return { columns, minimal: /极简|简约/.test(prompt), original: /保留配色|仅排版|只排版/.test(prompt) }
}

function bounded(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function candidate(targets: StyleTargets, seen: Set<string>, title: string, styles: Pick<StyleRow, 'key' | 'style'>[]) {
  const rows = readStyle(JSON.stringify({ styles }), targets)
  const json = JSON.stringify({ styles: rows.map(({ key, style }) => ({ key, style })) })
  if (!rows.length || seen.has(json)) return []
  seen.add(json)
  return [{ title, json, lines: rows.map(({ key, label, after }) => ({ key, label, after })) }]
}

export function paletteAlternatives(targets: StyleTargets) {
  const seen = new Set<string>()
  return paletteDrafts(targets).flatMap(({ title, styles }) => {
    const colors = [...new Set(styles.flatMap(({ style }) =>
      style.background ? [style.background, style.color] : [style.color]))]
    return candidate(targets, seen, title, styles).map((option) => ({ ...option, colors }))
  })
}

// 同类卡片优先整行排满。混排容器的 maxColumns 固定为 1，不代表原稿的多列布局有误。
function suggestedColumns(targets: StyleTargets, layer: StyleTargets['layers'][number]) {
  const { maxColumns, structure, current } = layer
  if (!maxColumns || !structure.children) return
  const children = targets.layers.filter((item) => item.structure.parent === layer.key)
  if (children.length !== structure.children || children.some((item) =>
    item.structure.constraints?.some((rule) => rule !== '令牌绑定'))) return
  if (targets.device === 'mobile')
    return (current.columns ?? 0) > 1 || structure.layout === '横排' ? 1 : undefined
  if (maxColumns > 1 && children.every((item) => item.kind === 'section')) {
    for (let count = maxColumns; count >= 2; count--) {
      if (children.length % count === 0) return count
    }
    if ((current.columns ?? 0) > maxColumns) return maxColumns
  }
}

export function layoutAlternatives(targets: StyleTargets) {
  return generate(targets, 'clean', '', undefined, true)
}

// 三版只计算样式补丁。切换后才构造当前预览树，外部模型结果只在已审范围内派生。
export function styleAlternatives(
  targets: StyleTargets, preset: Preset, instruction: string, reviewed?: string,
) {
  return generate(targets, preset, instruction, reviewed, false)
}

function generate(
  targets: StyleTargets, preset: Preset, instruction: string, reviewed: string | undefined, layoutOnly: boolean,
) {
  const intent = layoutIntent(reviewed ? '' : instruction, targets)
  const seed = readStyle(reviewed ?? draftStyle(targets, preset, instruction), targets)
  const byLayer = new Map(seed.map((row) => [row.key, row.style]))
  const phone = targets.device === 'mobile'
  const pad = targets.device === 'tablet'
  const seen = new Set<string>()
  return directions.flatMap(({ title, delta }) => {
    const styles = targets.layers.flatMap((layer) => {
      const { key, depth, kind, current, allowed, maxColumns } = layer
      const source = byLayer.get(key)
      if (reviewed && !source) return []
      const style: Style = { ...source }
      if (!reviewed) {
        if (layoutOnly) {
          // 仅从预设提取排版值，避免将来扩充预设时把其他外观字段带进快捷操作。
          for (const field of Object.keys(style) as (keyof Style)[]) {
            if (!['gap', 'padding', 'fontSize', 'lineHeight'].includes(field)) delete style[field]
          }
          const columns = suggestedColumns(targets, layer)
          if (columns) style.columns = columns
        } else if (intent.original) {
          delete style.color
          delete style.background
          delete style.fontFamily
          delete style.shadow
          delete style.radius
        } else if (intent.minimal) {
          if (allowed.includes('shadow')) style.shadow = 'none'
          if (allowed.includes('radius')) style.radius = 2
          if (allowed.includes('fontFamily')) style.fontFamily = 'sans'
        }
        if (!layoutOnly && maxColumns) {
          if (intent.columns && intent.columns <= maxColumns) style.columns = intent.columns
          else if (!intent.columns && (current.columns ?? 0) > maxColumns) style.columns = maxColumns
        }
      }
      if (delta) {
        const base = { ...current, ...style }
        // 派生已审提案时只微调原有字段，避免精确改色顺带改变排版。
        const canVary = (field: keyof Style) => allowed.includes(field) && (!reviewed || source?.[field] !== undefined)
        if (canVary('fontSize'))
          style.fontSize = bounded((base.fontSize ?? 16) + delta * (kind === 'heading' ? 4 : 1),
            kind === 'heading' ? 18 : 14, phone ? 36 : pad ? 48 : 64)
        if (canVary('lineHeight'))
          style.lineHeight = bounded(Math.round(((base.lineHeight ?? 1.5) + delta * 0.08) * 100) / 100, 1.15, 2)
        if (canVary('gap'))
          style.gap = bounded((base.gap ?? 0) + delta * 4, 4, phone ? 24 : pad ? 32 : 48)
        if (canVary('padding') && base.padding)
          style.padding = bounded(base.padding + delta * (depth || phone ? 4 : 8), 4, phone ? 24 : pad ? 40 : 64)
        if (!layoutOnly && kind === 'image' && canVary('radius') && !intent.minimal && !intent.original)
          style.radius = bounded((base.radius ?? 0) + delta * 4, 0, 32)
      }
      return Object.keys(style).length ? [{ key, style }] : []
    })
    return candidate(targets, seen, reviewed && !delta ? '原提案' : title, styles)
  })
}
