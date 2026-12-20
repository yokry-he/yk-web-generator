import { tokenKinds, validToken } from './designSystem'
import type { DesignNode, DesignPage, StyleToken, TokenField } from './model'

const labels: Record<StyleToken['kind'], string> = {
  color: '颜色', spacing: '间距', margin: '外边距', radius: '圆角',
  fontSize: '字号', fontFamily: '字体', weight: '字重', lineHeight: '行高',
}
const fields = Object.keys(tokenKinds) as TokenField[]
const limit = 64
type Use = { node: DesignNode; field: TokenField }
type Group = { kind: StyleToken['kind']; value: string | number; uses: Use[]; pages: Set<string> }

function sharedValues(pages: DesignPage[]) {
  const groups = new Map<string, Group>()
  function visit(node: DesignNode, page: string) {
    // 仅绑定基础值；断点覆盖、分边覆盖和已有引用均保持原状。
    for (const field of fields) {
      const kind = tokenKinds[field]
      const value = node.style[field]
      if (value === undefined || value === 0 || !validToken(kind, value) ||
          node.tokenRefs?.some((ref) => ref.field === field)) continue
      const key = kind + ':' + String(value).toLowerCase()
      let group = groups.get(key)
      if (!group) {
        group = { kind, value, uses: [], pages: new Set() }
        groups.set(key, group)
      }
      group.uses.push({ node, field })
      group.pages.add(page)
    }
    for (const child of node.children) visit(child, page)
  }
  for (const page of pages) for (const node of page.nodes) visit(node, page.id)
  return [...groups.values()].filter((group) => group.pages.size >= 2)
    .sort((a, b) => b.pages.size - a.pages.size || b.uses.length - a.uses.length)
}

// 只允许传入本次构造且尚未写入项目的页面。即使旧令牌同值，也不让新页意外跟随旧主题。
export function linkCreationStyles(pages: DesignPage[], existing: readonly StyleToken[]) {
  const candidates = sharedValues(pages)
  const ids = new Set(existing.map((token) => token.id))
  const names = new Set(existing.map((token) => token.name.trim()))
  const tokens: { token: StyleToken; pages: number; uses: number }[] = []
  let bindings = 0
  for (const { kind, value, uses, pages: targets } of candidates) {
    if (existing.length + tokens.length >= limit) break
    let index = 1
    while (ids.has('creation-' + kind + '-' + index) || names.has('创作' + labels[kind] + ' ' + index)) index++
    const id = 'creation-' + kind + '-' + index
    const name = '创作' + labels[kind] + ' ' + index
    ids.add(id)
    names.add(name)
    const token: StyleToken = kind === 'color' || kind === 'fontFamily'
      ? { id, name, kind, value: String(value) }
      : { id, name, kind, value: Number(value) }
    for (const { node, field } of uses) {
      node.tokenRefs ??= []
      node.tokenRefs.push({ field, tokenId: id })
    }
    bindings += uses.length
    tokens.push({ token, pages: targets.size, uses: uses.length })
  }
  return { tokens, bindings, skipped: candidates.length - tokens.length, limit }
}
