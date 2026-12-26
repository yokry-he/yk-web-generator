import { corners } from './appearance'
import { tokenKinds } from './designSystem'
import type { DesignDoc, DesignNode, NodeStyle, StyleToken, TokenField } from './model'

const roles = {
  ink: ['标题与正文色', 'color'],
  paper: ['区块底色', 'background'],
  accent: ['按钮底色', 'background'],
  inverse: ['按钮文字色', 'color'],
  fontSize: ['正文字号', 'fontSize'],
  fontFamily: ['标题与正文字体', 'fontFamily'],
  gap: ['区块间距', 'gap'],
  padding: ['区块内边距', 'padding'],
  radius: ['卡片与图片圆角', 'radius'],
  heading: ['标题字号', 'fontSize'],
  weight: ['标题字重', 'weight'],
  lineHeight: ['正文行高', 'lineHeight'],
  line: ['边框色', 'borderColor'],
  buttonRadius: ['按钮圆角', 'radius'],
  buttonPadding: ['按钮内边距', 'padding'],
  buttonWeight: ['按钮字重', 'weight'],
} as const
type Role = keyof typeof roles
type Use = { pageId: string; node: DesignNode; field: TokenField }
export interface ThemeTarget {
  key: string
  name: string
  kind: StyleToken['kind']
  role: Role | 'mixed' | StyleToken['kind']
  existing?: StyleToken
  uses: Use[]
}

function usageRole({ field, node }: Use): ThemeTarget['role'] {
  if (node.kind === 'button') {
    if (field === 'radius') return 'buttonRadius'
    if (field === 'padding') return 'buttonPadding'
    if (field === 'weight') return 'buttonWeight'
  }
  if (field === 'color') return node.kind === 'button' ? 'inverse' : 'ink'
  if (field === 'background') return node.kind === 'button' ? 'accent' : 'paper'
  if (field === 'borderColor') return 'line'
  if (field === 'gap' || field === 'padding') return field
  if (field === 'fontSize' && node.kind === 'heading') return 'heading'
  return tokenKinds[field]
}

export const themeGroups = [
  { key: 'color', label: '颜色' }, { key: 'type', label: '字体' },
  { key: 'space', label: '间距' }, { key: 'component', label: '组件' },
] as const
export type ThemeGroup = typeof themeGroups[number]['key']

export function usageGroup({ field, node }: Use): ThemeGroup {
  const kind = tokenKinds[field]
  if (kind === 'color') return 'color'
  if (kind === 'radius' || (node.kind === 'button' && (field === 'padding' || field === 'weight'))) return 'component'
  return kind === 'spacing' || kind === 'margin' ? 'space' : 'type'
}

function overrides(node: DesignNode, field: TokenField) {
  const styles = [node.style, node.mobile, node.tablet]
  const set = (key: keyof NodeStyle) => styles.some((s) => s?.[key] !== undefined)
  if (field === 'radius') return corners.some((key) =>
    set(key) || node.tokenRefs?.some((r) => r.field === key))
  if (field === 'padding') return set('paddingTop') || set('paddingRight') || set('paddingBottom') || set('paddingLeft')
  if (field === 'gap') return set('rowGap') || set('columnGap')
  if (field === 'background') return set('backgroundImage') || set('gradientEnd') || set('overlayColor')
  return false
}

// 不把透明嵌套布局涂成实色，也不在照片或深色底上统一套用深色文字。
function lightSurface(node: DesignNode, parentLight: boolean, tokens: Map<string, StyleToken>) {
  if (overrides(node, 'background')) return false
  const ref = node.tokenRefs?.find((r) => r.field === 'background')
  const base = ref ? tokens.get(ref.tokenId)?.value : node.style.background
  return [base, node.mobile?.background, node.tablet?.background].every((color, i) => {
    if (!color) return i > 0 || parentLight
    if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) return false
    const [r, g, b] = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b >= 160
  })
}

function freeRoles(node: DesignNode, light: boolean, rigid: boolean, top: boolean): Role[] {
  const { kind, style } = node
  const available: Role[] = []
  if (kind === 'text' || kind === 'heading') {
    if (light) available.push('ink')
    if (!rigid) {
      available.push('fontFamily')
      if (kind === 'text') available.push('fontSize')
      if (kind === 'heading') available.push('heading', 'weight')
      if (kind === 'text' && style.lineHeight !== undefined) available.push('lineHeight')
    }
  }
  if (kind === 'section' || kind === 'form') {
    if (light && (top || style.background)) available.push('paper')
    if (!rigid) {
      if (style.widthMode !== 'fixed' && (top || style.padding)) available.push('padding')
      if (kind === 'form' || node.children.length > 1) available.push('gap')
    }
    if (style.background || style.radius || kind === 'form') available.push('radius')
  }
  if (kind === 'button') {
    if (!node.tokenRefs?.some((r) => r.field === 'background' || r.field === 'color') &&
        !overrides(node, 'background')) available.push('accent', 'inverse')
    available.push('buttonRadius')
    if (!rigid) {
      available.push('buttonWeight')
      if (style.widthMode !== 'fixed') available.push('buttonPadding')
    }
  }
  if (style.borderWidth && (kind === 'button' || kind === 'section' || kind === 'form')) available.push('line')
  if (kind === 'image' && !style.shapeMask) available.push('radius')
  return available.filter((role) => {
    const field = roles[role][1]
    return !node.tokenRefs?.some((r) => r.field === field) && !overrides(node, field)
  })
}

export function themeTargets(doc: DesignDoc, bindingPageId?: string) {
  const tokens = new Map(doc.styleTokens?.map((token) => [token.id, token]))
  const bound = new Map<string, Use[]>()
  const protectedIds = new Set<string>()
  const free = new Map<Role, Use[]>()
  let skipped = 0
  function visit(node: DesignNode, pageId: string, blocked: boolean, rigid: boolean, light: boolean, top = false): boolean {
    blocked ||= !!(node.locked || node.hidden || node.reusable || node.sourceId || node.kind === 'instance')
    rigid ||= [node.style, node.mobile, node.tablet].some((s) =>
      s?.freeLayout || s?.heightMode === 'fixed' || s?.position === 'absolute')
    light = lightSurface(node, light, tokens)
    // 父层继承值与间距同样会影响锁定子树；保留父层，但继续独立检查未锁定的兄弟层。
    let safe = !blocked && !node.textRuns?.length
    for (const child of node.children) {
      if (!visit(child, pageId, blocked, rigid, light)) safe = false
    }
    if (!safe) skipped++
    for (const { tokenId, field } of node.tokenRefs ?? []) {
      const list = bound.get(tokenId) ?? []
      const use = { pageId, node, field }
      list.push(use)
      bound.set(tokenId, list)
      // 改值会同步全部引用；不能只从影响统计中减去锁定层。
      // 共用令牌不能只改其中一类，例如按钮内边距和布局间距共用时，保留两者。
      if (!safe || overrides(node, field) || usageGroup(list[0]) !== usageGroup(use))
        protectedIds.add(tokenId)
    }
    if (safe && pageId === bindingPageId) {
      for (const role of freeRoles(node, light, rigid, top)) {
        const list = free.get(role) ?? []
        list.push({ pageId, node, field: roles[role][1] })
        free.set(role, list)
      }
    }
    return safe
  }
  for (const page of doc.pages)
    page.nodes.forEach((node) => visit(node, page.id, false, false, true, true))

  const targets: ThemeTarget[] = []
  doc.styleTokens?.forEach((existing, index) => {
    const uses = bound.get(existing.id)
    if (!uses || protectedIds.has(existing.id)) return
    const role = usageRole(uses[0])
    targets.push({
      key: 'T' + (index + 1), name: existing.name, kind: existing.kind, existing, uses,
      role: uses.every((use) => usageRole(use) === role) ? role : 'mixed',
    })
  })
  const capacity = 64 - tokens.size
  if (capacity > 0) for (const role of Object.keys(roles) as Role[]) {
    const uses = free.get(role)
    if (!uses) continue
    const [label, field] = roles[role]
    let name: string = label
    for (let i = 2; doc.styleTokens?.some((token) => token.name.trim() === name); i++) name = label + ' ' + i
    targets.push({ key: role, name, role, kind: tokenKinds[field], uses })
  }
  return { targets, skipped, protectedCount: protectedIds.size, capacity }
}
