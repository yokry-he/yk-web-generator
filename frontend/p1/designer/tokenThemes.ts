import type { DesignDoc, DesignNode, StyleTheme, StyleToken } from './model'
import { validToken } from './designSystem'

export const fontFamilies = [
  { value: 'sans', label: '无衬线' },
  { value: 'serif', label: '衬线' },
  { value: 'mono', label: '等宽' },
  { value: 'kai', label: '楷体' },
  { value: 'fangsong', label: '仿宋' },
]

export function displayValue(token: StyleToken) {
  if (token.kind === 'fontFamily') return fontFamilies.find((item) => item.value === token.value)?.label ?? String(token.value)
  if (token.kind === 'color' || token.kind === 'weight') return String(token.value)
  return token.value + (token.kind === 'lineHeight' ? ' 倍' : ' px')
}

const palettes = {
  light: { ink: '#20242D', muted: '#555E70', paper: '#FFFFFF', surface: '#F1F4F8', line: '#CDD3DD', accent: '#2456B8', inverse: '#FFFFFF' },
  dark: { ink: '#F4F6FB', muted: '#B8C0D0', paper: '#16181E', surface: '#242831', line: '#474E5C', accent: '#97BCFF', inverse: '#101C32' },
}
type Role = keyof typeof palettes.light
export type ThemeChoice = keyof typeof palettes | StyleTheme

// 只计算实际存储的字段，不重复展开组件实例；预设以最常见的字段用途作为缺省角色。
export function tokenUsage(doc: DesignDoc) {
  const counts = new Map<string, number>()
  const roles = new Map<string, Map<Role, number>>()
  function visit(node: DesignNode) {
    for (const { tokenId, field } of node.tokenRefs ?? []) {
      counts.set(tokenId, (counts.get(tokenId) ?? 0) + 1)
      if (field !== 'color' && field !== 'background' && field !== 'borderColor') continue
      const role = field === 'borderColor' ? 'line'
        : field === 'color' ? node.kind === 'button' ? 'inverse' : 'ink'
        : node.kind === 'button' ? 'accent' : 'paper'
      const scores = roles.get(tokenId) ?? new Map<Role, number>()
      scores.set(role, (scores.get(role) ?? 0) + 1)
      roles.set(tokenId, scores)
    }
    node.children.forEach(visit)
  }
  doc.pages.forEach((page) => page.nodes.forEach(visit))
  return { counts, roles }
}

function colorRole(token: StyleToken, usage: ReturnType<typeof tokenUsage>): Role {
  const name = token.name
  if (/品牌|主色|强调|accent|primary/i.test(name)) return 'accent'
  if (/辅助|次要|muted/i.test(name)) return 'muted'
  if (/面板|卡片|surface/i.test(name)) return 'surface'
  if (/边框|边线|分隔|border/i.test(name)) return 'line'
  if (/背景|底色|background/i.test(name)) return 'paper'
  if (/文字|正文|标题|text/i.test(name)) return 'ink'
  const scores = usage.roles.get(token.id)
  return scores ? [...scores].sort((a, b) => b[1] - a[1])[0][0] : 'accent'
}

function starterTokens(mode: keyof typeof palettes): StyleToken[] {
  const colors = palettes[mode]
  return [
    { id: 'base-ink', kind: 'color', name: '正文色', value: colors.ink },
    { id: 'base-paper', kind: 'color', name: '背景色', value: colors.paper },
    { id: 'base-accent', kind: 'color', name: '品牌色', value: colors.accent },
    { id: 'base-line', kind: 'color', name: '边框色', value: colors.line },
    { id: 'base-space', kind: 'spacing', name: '模块间距', value: 16 },
    { id: 'base-margin', kind: 'margin', name: '外边距', value: 12 },
    { id: 'base-radius', kind: 'radius', name: '卡片圆角', value: 8 },
    { id: 'base-font', kind: 'fontFamily', name: '正文字体', value: 'sans' },
    { id: 'base-size', kind: 'fontSize', name: '正文字号', value: 16 },
    { id: 'base-weight', kind: 'weight', name: '标题字重', value: 600 },
    { id: 'base-leading', kind: 'lineHeight', name: '正文行高', value: 1.6 },
  ]
}

export function captureTheme(name: string, tokens: StyleToken[]): StyleTheme {
  return { name: name.trim(), values: tokens.map(({ id, value }) => ({ tokenId: id, value })) }
}

export function previewTheme(tokens: StyleToken[], choice: ThemeChoice, usage: ReturnType<typeof tokenUsage>) {
  const saved = typeof choice === 'string' ? undefined : new Map(choice.values.map((item) => [item.tokenId, item.value]))
  const next = !tokens.length && typeof choice === 'string' ? starterTokens(choice) : tokens.map((token): StyleToken => {
    const value = typeof choice === 'string' && token.kind === 'color'
      ? palettes[choice][colorRole(token, usage)] : saved?.get(token.id)
    // 新增的令牌不属于旧快照，切换时保留当前值。
    if (value === token.value || !validToken(token.kind, value)) return token
    const { id, name, kind } = token
    if (kind === 'color' || kind === 'fontFamily')
      return typeof value === 'string' ? { id, name, kind, value } : token
    return typeof value === 'number' ? { id, name, kind, value } : token
  })
  const changes = next.flatMap((token, i) => token === tokens[i] ? [] : [{ token, before: tokens[i] }])
  const count = changes.reduce((sum, { token }) => sum + (usage.counts.get(token.id) ?? 0), 0)
  return { next, changes, count }
}
