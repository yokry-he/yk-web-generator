import { corners } from './appearance'
import { applyProjectStyles, type ProjectStyleEdit } from './engine'
import type { DesignDoc, DesignNode, NodeStyle, StyleToken, TokenField, TokenRef } from './model'
import { fonts } from './richText'
import { palettes, resolvePalette } from './workbenchPalette'

export interface ThemeSettings {
  id: string
  dark: boolean
  accent: string
  radius: number
  fontSize: number
  fontFamily?: NodeStyle['fontFamily']
  gap: number
}

const prefix = 'yk-theme-'
const labels = {
  bg: '页面背景', surface: '面板背景', text: '正文颜色', muted: '次要文字',
  line: '边框颜色', primary: '交互主色', on: '主按钮文字', accent: '品牌原色',
  radius: '控件圆角', fontSize: '正文字号', gap: '模块间距', fontFamily: '项目字体',
}
type Role = keyof typeof labels
const roles = Object.keys(labels) as Role[]
const ids = new Set(roles.map((role) => prefix + role))

export function initialTheme(doc: DesignDoc): ThemeSettings {
  const values = new Map(doc.styleTokens?.map((item) => [item.id, item.value]))
  const dark = values.get(prefix + 'on') === '#000000'
  // 极简白与浅色模式的午夜黑共用底色；品牌色可自定义，不能用来判断预设。
  const match = palettes.find((p) => {
    const { bg, text } = resolvePalette(p.id, dark)
    return bg === values.get(prefix + 'bg') && text === values.get(prefix + 'text')
  }) ?? palettes[0]
  const accent = values.get(prefix + 'accent')
  const family = values.get(prefix + 'fontFamily')
  return {
    id: match.id, dark, accent: typeof accent === 'string' ? accent : match.accent,
    radius: Number(values.get(prefix + 'radius') ?? 6),
    fontSize: Number(values.get(prefix + 'fontSize') ?? 16),
    fontFamily: typeof family === 'string' && Object.hasOwn(fonts, family) ? family as NodeStyle['fontFamily'] : undefined,
    gap: Number(values.get(prefix + 'gap') ?? 16),
  }
}

function themeTokens(doc: DesignDoc, settings: ThemeSettings) {
  const colors = resolvePalette(settings.id, settings.dark, settings.accent)
  const tokens = [...(doc.styleTokens ?? [])]
  const existing = tokens.filter((token) => ids.has(token.id))
  const names = new Set(tokens.map((token) => token.name.trim()))
  for (const role of roles) {
    if (role === 'fontFamily' && !settings.fontFamily) continue
    const id = prefix + role
    const old = existing.find((token) => token.id === id)
    let name = old?.name ?? '项目主题 · ' + labels[role]
    if (!old) {
      for (let i = 2; names.has(name); i++) name = '项目主题 · ' + labels[role] + ' ' + i
      names.add(name)
    }
    const token: StyleToken = role === 'fontFamily'
      ? { id, name, kind: role, value: settings.fontFamily! }
      : role === 'radius' || role === 'fontSize' || role === 'gap'
      ? { id, name, kind: role === 'gap' ? 'spacing' : role, value: settings[role] }
      : { id, name, kind: 'color', value: role === 'accent' ? settings.accent : colors[role] }
    if (old) {
      if (old.kind !== token.kind || (existing.length < roles.length - 1 && !old.name.startsWith('项目主题 · ')) ||
          (role === 'fontFamily' && !old.name.startsWith('项目主题 · ')))
        throw new Error('已有同名标识的样式令牌，请先检查项目令牌')
      tokens[tokens.indexOf(old)] = token
    } else tokens.push(token)
  }
  if (tokens.length > 64) throw new Error('项目样式令牌不足，请先释放 ' + (tokens.length - 64) + ' 个名额')
  return tokens
}

// 在原始样式上识别角色，避免第二次换色时根据上一次的渲染色重新分类。
// 不改原始值，解绑后仍可恢复单层设计；设备覆盖继续由渲染器最后应用。
export function planProjectTheme(doc: DesignDoc, settings: ThemeSettings | undefined, presentation = doc.presentation) {
  // 只更换导航、动效或语言时，不占用令牌名额，也不重新绑定已手工调整的图层。
  if (!settings) {
    const edit: ProjectStyleEdit = {
      type: 'projectStyles', base: doc, presentation, tokens: doc.styleTokens ?? [], bindings: new Map(),
    }
    return { draft: applyProjectStyles(doc, edit), edit, count: 0, rebound: 0, protectedCount: 0 }
  }
  const tokens = themeTokens(doc, settings)
  const changed = new Set(tokens.filter((token) =>
    !doc.styleTokens?.some((old) => old.id === token.id && old.value === token.value),
  ).map((token) => token.id))
  const bindings = new Map<DesignNode, TokenRef[]>()
  let rebound = 0
  let count = 0
  let protectedCount = 0
  function visit(node: DesignNode, pageId: string, top: boolean, photo: boolean, rigid: boolean, locked: boolean) {
    const { kind, style, tokenRefs = [] } = node
    locked ||= !!(node.locked || node.reusable || node.hidden || kind === 'instance')
    const styles = [style, node.tablet, node.mobile]
    rigid ||= styles.some((s) => s?.freeLayout || s?.heightMode === 'fixed' || s?.position === 'absolute')
    const artwork = styles.some((s) => s?.backgroundImage || s?.gradientEnd || s?.overlayColor)
    const localColor = styles.slice(1).some((s) => s?.background || s?.color)
    photo = artwork || localColor || (photo && !style.background)
    let safe = !locked && !node.textRuns?.length
    for (const child of node.children) {
      if (!visit(child, pageId, false, photo, rigid, locked)) safe = false
    }
    if (!safe) {
      if (tokenRefs.some((r) => changed.has(r.tokenId)))
        throw new Error('受保护图层正在引用本次修改的主题令牌，请先解除绑定或保护')
      protectedCount++
      return false
    }

    const refs = [...tokenRefs]
    function bind(field: TokenField, role: Role) {
      const index = refs.findIndex((r) => r.field === field)
      const next = { field, tokenId: prefix + role }
      if (index < 0) refs.push(next)
      else if (next.tokenId !== refs[index].tokenId) {
        if (!ids.has(refs[index].tokenId)) rebound++
        refs[index] = next
      }
    }
    if (!photo) {
      if (kind === 'button') {
        const nav = node.href?.startsWith('#') && node.href !== '#' + pageId && style.padding !== undefined && style.padding <= 8
        bind('background', nav ? 'surface' : 'primary')
        bind('color', nav ? 'primary' : 'on')
      } else if (kind !== 'image' && kind !== 'divider') {
        if (top && kind === 'section') bind('background', 'bg')
        else if (style.background || kind === 'form' || tokenRefs.some((r) => r.field === 'background'))
          bind('background', 'surface')
        if (kind !== 'section' || style.color)
          bind('color', kind === 'text' && (style.fontSize ?? 16) < 16 && (style.weight ?? 400) < 600 ? 'muted' : 'text')
      }
      if (style.borderWidth || style.borderColor) bind('borderColor', 'line')
    }
    if (kind === 'text' && !rigid && (style.fontSize ?? 16) <= 16) bind('fontSize', 'fontSize')
    if (settings?.fontFamily && !rigid && ['text', 'heading', 'button'].includes(kind) &&
        !style.fontFamily && !refs.some((r) => r.field === 'fontFamily')) bind('fontFamily', 'fontFamily')
    if ((kind === 'form' || (kind === 'section' && style.gap && node.children.length > 1)) &&
        !rigid && !styles.some((s) => s?.columnGap !== undefined || s?.rowGap !== undefined)) bind('gap', 'gap')
    if ((kind === 'button' || kind === 'form' || (kind === 'image' && !style.shapeMask) || style.radius) &&
        !corners.some((key) => styles.some((s) => s?.[key] !== undefined) || refs.some((r) => r.field === key)))
      bind('radius', 'radius')
    if (refs.some((r, i) => tokenRefs[i] !== r)) bindings.set(node, refs)
    if (bindings.has(node) || refs.some((r) => changed.has(r.tokenId))) count++
    return true
  }
  for (const page of doc.pages) for (const node of page.nodes) visit(node, page.id, true, false, false, false)
  const edit: ProjectStyleEdit = { type: 'projectStyles', base: doc, presentation, tokens, bindings }
  return { draft: applyProjectStyles(doc, edit), edit, count, rebound, protectedCount }
}
