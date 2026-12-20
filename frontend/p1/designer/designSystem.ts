import type { DesignNode, StyleTheme, StyleToken, TokenField } from './model'

export const themeLimit = 8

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
// 先消耗预算再进入下一层，恶意扇出也只访问至多 1000 + 3001 个节点。
export function expansionError(
  roots: DesignNode[][],
  sources: ReadonlyMap<string, DesignNode> | undefined,
  mode: 'document' | 'canvas' = 'document',
) {
  const path = new Set<string>()
  let remaining = 3000
  let actual = 1000
  function walk(node: DesignNode, depth: number): string | undefined {
    if (depth > 10) return '节点最多嵌套 10 层'
    if (path.size) {
      if (--remaining < 0) return '项目实例展开后最多包含 3000 个节点'
    } else if (--actual < 0) return '项目最多包含 1000 个节点'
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
    for (const node of nodes) {
      const error = walk(node, 1)
      if (error) return error
    }
  }
}
