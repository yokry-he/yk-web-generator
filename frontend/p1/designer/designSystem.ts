import type { ComputedRef, InjectionKey } from 'vue'
import type { DesignNode, StyleTheme, StyleToken, TokenField } from './model'
import type { GlobalThemeOverrides } from 'naive-ui'
import { fonts } from './richText'

export const themeLimit = 8
// 大项目按页编辑，不放大单画布开销和组件展开预算。
export const pageNodeLimit = 1000
export const projectNodeLimit = 5000

export const tokenKinds: Record<TokenField, StyleToken['kind']> = {
  color: 'color',
  background: 'color',
  borderColor: 'color',
  padding: 'spacing',
  gap: 'spacing',
  marginTop: 'margin',
  marginRight: 'margin',
  marginBottom: 'margin',
  marginLeft: 'margin',
  radius: 'radius',
  radiusTopLeft: 'radius',
  radiusTopRight: 'radius',
  radiusBottomLeft: 'radius',
  radiusBottomRight: 'radius',
  fontSize: 'fontSize',
  fontFamily: 'fontFamily',
  weight: 'weight',
  lineHeight: 'lineHeight',
}

// 令牌只允许直接的、带类型的值，不能把 CSS、表达式或另一个令牌传给画布。
export function validToken(kind: unknown, value: unknown) {
  if (kind === 'color') return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
  if (kind === 'fontFamily') return value === 'sans' || value === 'serif' || value === 'mono' || value === 'kai' || value === 'fangsong'
  if (typeof value !== 'number') return false
  if (kind === 'margin') return Number.isInteger(value) && value >= 0 && value <= 320
  if (kind === 'weight') return [400, 500, 600, 700].includes(value)
  if (kind === 'lineHeight') return value >= 1 && value <= 3
  if (kind === 'fontSize') return value >= 10 && value <= 128
  return (kind === 'spacing' || kind === 'radius') && value >= 0 && value <= 200
}

// 令牌、绑定与属性是经过字段白名单检查且不含可选字段的扁平记录。
export function sameRecords<T extends object>(a?: T[], b?: T[]) {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every((row, i) => (Object.keys(row) as (keyof T)[]).every((key) => row[key] === b[i][key]))
}

export function sameThemes(a: StyleTheme[] = [], b: StyleTheme[] = []) {
  return a === b || (a.length === b.length && a.every((theme, i) =>
    theme.name === b[i].name && sameRecords(theme.values, b[i].values)))
}

// 保持已有只读 Map 接口，让编辑、预览与独立工程通过同一个快照取得项目资源。
export class DesignSources extends Map<string, DesignNode> {
  readonly tokens: ReadonlyMap<string, StyleToken>

  constructor(tokens?: StyleToken[]) {
    super()
    this.tokens = new Map(tokens?.map((item) => [item.id, item]))
  }
}

// 以项目底色和黑白文字的对比度交点判断深浅，不跟随工作台或系统外观。
function surfaceScheme(bg: string) {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(bg.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.179 ? 'dark' : 'light'
}

// 只认完整的一组保留令牌，避免旧项目或删除部分令牌后出现半套配色。
export function projectSurface(sources?: ReadonlyMap<string, DesignNode>) {
  if (!(sources instanceof DesignSources)) return
  const { tokens } = sources
  const radius = tokens.get('yk-theme-radius')
  if (radius?.kind !== 'radius' || !validToken('radius', radius.value)) return
  const vars: Record<`--yk-theme-${string}`, string> = {}
  for (const key of ['bg', 'surface', 'text', 'muted', 'line', 'primary', 'on']) {
    const token = tokens.get('yk-theme-' + key)
    if (token?.kind !== 'color' || !validToken('color', token.value)) return
    vars[`--yk-theme-${key}`] = token.value
  }
  vars['--yk-theme-radius'] = radius.value + 'px'
  const family = tokens.get('yk-theme-fontFamily')
  if (family?.kind === 'fontFamily' && Object.hasOwn(fonts, family.value))
    vars['--yk-theme-font'] = fonts[family.value as keyof typeof fonts]
  for (const [role, kind, name] of [['fontSize', 'fontSize', 'size'], ['gap', 'spacing', 'gap']] as const) {
    const token = tokens.get('yk-theme-' + role)
    if (token?.kind === kind && validToken(kind, token.value)) vars[`--yk-theme-${name}`] = token.value + 'px'
  }
  vars['--yk-theme-scheme'] = surfaceScheme(vars['--yk-theme-bg'])
  return vars
}

// 组件库浮层可能被挂到 body，不能依赖画布元素的 CSS 继承。
export function projectControls(vars: ReturnType<typeof projectSurface>): GlobalThemeOverrides | null {
  if (!vars) return null
  const primary = vars['--yk-theme-primary']
  return {
    common: {
      primaryColor: primary, primaryColorHover: primary, primaryColorPressed: primary,
      primaryColorSuppl: primary, borderColor: vars['--yk-theme-line'], borderRadius: vars['--yk-theme-radius'],
      textColor1: vars['--yk-theme-text'], textColor2: vars['--yk-theme-text'], textColor3: vars['--yk-theme-muted'],
      placeholderColor: vars['--yk-theme-muted'], inputColor: vars['--yk-theme-bg'], popoverColor: vars['--yk-theme-surface'],
      ...(vars['--yk-theme-font'] ? { fontFamily: vars['--yk-theme-font'] } : {}),
    },
    Button: { textColorPrimary: vars['--yk-theme-on'], textColorHoverPrimary: vars['--yk-theme-on'] },
  }
}

// 表单按钮计算交互色时需要已校验的真实色值，不能传 CSS var()。
export const projectSurfaceKey: InjectionKey<ComputedRef<ReturnType<typeof projectSurface>>> = Symbol('projectSurface')

// 保留未命中分支的对象身份。实例先合并变体与本地引用，再由它自己的画布解析。
export function projectStyles(nodes: DesignNode[], tokens: ReadonlyMap<string, StyleToken>): DesignNode[] {
  if (!tokens.size) return nodes
  let next: DesignNode[] | undefined
  nodes.forEach((node, index) => {
    if (node.kind === 'instance') return
    const children = node.children.length ? projectStyles(node.children, tokens) : node.children
    let style = node.style
    for (const { field, tokenId } of node.tokenRefs ?? []) {
      const token = tokens.get(tokenId)
      if (!token || !Object.hasOwn(tokenKinds, field) || tokenKinds[field] !== token.kind) continue
      if (!validToken(token.kind, token.value) || style[field] === token.value) continue
      if (style === node.style) style = { ...style }
      Object.assign(style, { [field]: token.value })
    }
    if (children !== node.children || style !== node.style) {
      next ??= nodes.slice()
      next[index] = { ...node, style, children }
    }
  })
  return next ?? nodes
}

// 每次实际出现都扣预算，不能对同一来源去重；沿当前路径防环，允许兄弟实例共享源。
// 每页独立扣除真实图层，跨页共用实例展开预算。
export function expansionError(
  roots: DesignNode[][],
  sources: ReadonlyMap<string, DesignNode> | undefined,
  mode: 'document' | 'canvas' = 'document',
) {
  const path = new Set<string>()
  let remaining = 3000
  let actual = pageNodeLimit
  let total = projectNodeLimit
  function walk(node: DesignNode, depth: number): string | undefined {
    if (depth > 10) return '节点最多嵌套 10 层'
    if (path.size) {
      if (--remaining < 0) return '项目实例展开后最多包含 3000 个节点'
    } else if (--actual < 0) return '每页最多包含 1000 个节点'
    else if (--total < 0) return '项目最多包含 5000 个节点'
    if (node.kind === 'instance') {
      const source = sources?.get(node.sourceId ?? '')
      // 失联层没有可展开的子树。画布保留它的位置供布局检查定位，保存仍严格拒绝。
      if (!source && mode === 'canvas') return
      if (!source || source.id !== node.sourceId || !source.reusable || source.kind === 'instance')
        return '找不到可复用源图层，请先解除关联实例'
      if (path.has(source.id)) return '可复用组件不能循环引用'
      if (path.size >= 5) return '组件引用最多嵌套 5 层'
      path.add(source.id)
      const error = walk(source, 1)
      path.delete(source.id)
      return error
    }
    for (const child of node.children) {
      const error = walk(child, depth + 1)
      if (error) return error
    }
  }
  for (const nodes of roots) {
    actual = pageNodeLimit
    for (const node of nodes) {
      const error = walk(node, 1)
      if (error) return error
    }
  }
}
