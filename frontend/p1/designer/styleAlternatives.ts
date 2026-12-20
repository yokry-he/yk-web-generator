import { draftStyle, readStyle, type StyleTargets, type StyleRow } from './redesign'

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
  if (/不改|不要|别动|仅调整|只改|不动|除.+以外|保持.+不变|\bL\d+/i.test(prompt))
    throw Error('智能排版处理整个所选范围。精确指定图层或排除条件请用「继续修改」或模型提案。')
  const columns = /单列|一列|1列/.test(prompt) ? 1 : /两列|双列|二列|2列/.test(prompt) ? 2 :
    /三列|3列/.test(prompt) ? 3 : /四列|4列/.test(prompt) ? 4 : undefined
  if (columns && !targets.layers.some((layer) => (layer.maxColumns ?? 0) >= columns))
    throw Error('该断点没有适合此列数的可编辑容器，请检查选区与布局约束。')
  return { columns, minimal: /极简|简约/.test(prompt), original: /保留配色|仅排版|只排版/.test(prompt) }
}

function bounded(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

// 三版只计算样式补丁。切换后才构造当前预览树，外部模型结果只在已审范围内派生。
export function styleAlternatives(
  targets: StyleTargets, preset: Preset, instruction: string, reviewed?: string,
) {
  const intent = layoutIntent(reviewed ? '' : instruction, targets)
  const seed = readStyle(reviewed ?? draftStyle(targets, preset, instruction), targets)
  const byLayer = new Map(seed.map((row) => [row.key, row.style]))
  const phone = targets.device === 'mobile'
  const pad = targets.device === 'tablet'
  const seen = new Set<string>()
  return directions.flatMap(({ title, delta }) => {
    const styles = targets.layers.flatMap(({ key, depth, kind, current, allowed, maxColumns }) => {
      const source = byLayer.get(key)
      if (reviewed && !source) return []
      const style: Style = { ...source }
      if (!reviewed) {
        if (intent.original) {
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
        if (maxColumns) {
          if (intent.columns && intent.columns <= maxColumns) style.columns = intent.columns
          else if (!intent.columns && (current.columns ?? 0) > maxColumns) style.columns = maxColumns
        }
      }
      if (delta) {
        const base = { ...current, ...style }
        if (allowed.includes('fontSize'))
          style.fontSize = bounded((base.fontSize ?? 16) + delta * (kind === 'heading' ? 4 : 1),
            kind === 'heading' ? 18 : 14, phone ? 36 : pad ? 48 : 64)
        if (allowed.includes('lineHeight'))
          style.lineHeight = bounded(Math.round(((base.lineHeight ?? 1.5) + delta * 0.08) * 100) / 100, 1.15, 2)
        if (allowed.includes('gap'))
          style.gap = bounded((base.gap ?? 0) + delta * 4, 4, phone ? 24 : pad ? 32 : 48)
        if (allowed.includes('padding') && base.padding)
          style.padding = bounded(base.padding + delta * (depth || phone ? 4 : 8), 4, phone ? 24 : pad ? 40 : 64)
        if (kind === 'image' && allowed.includes('radius') && !intent.minimal && !intent.original)
          style.radius = bounded((base.radius ?? 0) + delta * 4, 0, 32)
      }
      return Object.keys(style).length ? [{ key, style }] : []
    })
    const rows = readStyle(JSON.stringify({ styles }), targets)
    const json = JSON.stringify({ styles: rows.map(({ key, style }) => ({ key, style })) })
    if (!rows.length || seen.has(json)) return []
    seen.add(json)
    const lines = rows.map(({ key, label, after }) => ({ key, label, after }))
    return [{ title: reviewed && !delta ? '原提案' : title, json, lines }]
  })
}
