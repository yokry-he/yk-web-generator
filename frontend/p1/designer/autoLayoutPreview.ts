import { deviceStyle, nodeStyle } from './canvasStyle'
import { autoStack, protectedLayout, suggestLayout, type Density, type LayoutPreset, type LayoutSuggestion } from './autoLayout'
import type { DesignNode, Device, NodeStyle } from './model'

const px = (value: string) => Number.parseFloat(value) || 0
const flow = (style: NodeStyle) => style.columns ? 'grid' : style.direction ?? 'column'
const stacked = (style: NodeStyle): NodeStyle => ({ ...style, columns: 0, direction: 'column', wrap: false })

// 画布节点为 border-box。保留分数像素，避免临界宽度被 clientWidth 取整后误判。
function contentWidth(css: CSSStyleDeclaration) {
  return px(css.width) - px(css.paddingLeft) - px(css.paddingRight)
    - px(css.borderLeftWidth) - px(css.borderRightWidth)
}

// 副本仅承载已渲染内容，不挂载编辑器、表单或动效。保留变量、素材与令牌的实际呈现。
export function copyLayer(source: HTMLElement) {
  const copy = source.cloneNode(true) as HTMLElement
  copy.inert = true
  copy.classList.remove('yk-canvas-selected')
  copy.removeAttribute('id')
  for (const item of copy.querySelectorAll('[id]')) item.removeAttribute('id')
  const inherited = getComputedStyle(source)
  Object.assign(copy.style, {
    width: inherited.width, margin: '0', flex: 'none',
    // 抽屉中没有原来的父容器，保留主轴分配或交叉轴拉伸得到的可用高度。
    ...(source.dataset.heightMode === 'fill' ? { height: inherited.height } : {}),
    color: inherited.color, font: inherited.font, textAlign: inherited.textAlign,
  })
  return copy
}

// 复用画布对网格、弹性主轴和填充尺寸的计算，只替换本次布局引起的差异。
function project(el: HTMLElement, node: DesignNode, before: NodeStyle, after: NodeStyle,
  oldParent?: NodeStyle, newParent?: NodeStyle) {
  const oldCss = nodeStyle(node, before, undefined, oldParent)
  const newCss = nodeStyle(node, after, undefined, newParent)
  const changes: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(oldCss), ...Object.keys(newCss)])) {
    const name = key as keyof typeof oldCss
    if (oldCss[name] !== newCss[name]) changes[key] = newCss[name] ?? ''
  }
  Object.assign(el.style, changes)
}

export function previewLayout(paper: HTMLElement, source: HTMLElement, root: DesignNode,
  device: Device, density: Density, nested: boolean, stackAt?: number, preset: LayoutPreset = 'auto',
  excluded: ReadonlySet<string> = new Set()) {
  const suggestions: (LayoutSuggestion & { id: string; depth: number; included: boolean })[] = []
  const copy = copyLayer(source)
  paper.replaceChildren(copy)
  let skipped = 0
  // 同层先读后写。父级改排后的子容器即使不参与推荐，也要按新宽度投影自动单列。
  let level = [{ node: root, el: copy }]
  let depth = 0
  while (level.length) {
    const descendants: typeof level = []
    const updates: (() => void)[] = []
    for (const { node, el } of level) {
      const recommend = nested || node === root
      const style = deviceStyle(node, device)
      const wasStacked = el.dataset.flow !== flow(style)
      const children = Array.from(el.children) as HTMLElement[]
      if (protectedLayout(node, device) || (wasStacked && (!stackAt || el.dataset.flow !== 'column'))
        || children.length !== node.children.length
        || children.some((child, i) => child.dataset.nodeId !== node.children[i].id)) {
        if (recommend) skipped++
        continue
      }
      const css = getComputedStyle(el)
      const width = contentWidth(css)
      // 明确指定的排列只作用于选区本身，避免把卡片内部的标题和正文也分栏。
      const choice = node === root || preset === 'spacing' ? preset : 'auto'
      const result = recommend && suggestLayout(node, device, density, {
        width, stackAt, columnGap: px(css.columnGap), rowGap: px(css.rowGap),
        widths: choice === 'auto' ? new Map(children.map((item) => [item.dataset.nodeId!, item.offsetWidth])) : new Map(),
      }, choice)
      // 取消父级时不投影其补丁，下一层直接按保留的轨道和间距重新测量。
      const included = !excluded.has(node.id)
      if (result) suggestions.push({ ...result, id: node.id, depth, included })
      else if (recommend && node.children.length > 1) skipped++
      const command = included && result && result.command
      const nowStacked = autoStack(style, width, stackAt)
      if (command || nowStacked !== wasStacked) {
        const before = wasStacked ? stacked(style) : style
        const next = command ? deviceStyle({ ...node, ...command.patch }, device) : nowStacked ? stacked(style) : style
        updates.push(() => {
          project(el, node, before, next)
          el.dataset.flow = flow(next)
          if (next.columns) el.dataset.columns = String(next.columns)
          else delete el.dataset.columns
          node.children.forEach((child, i) => {
            const item = deviceStyle(child, device)
            project(children[i], child, item, item, before, next)
          })
        })
      }
      if (nested || stackAt) node.children.forEach((child, i) => {
        if (child.kind === 'section' && child.children.length) descendants.push({ node: child, el: children[i] })
      })
    }
    for (const update of updates) update()
    level = descendants
    depth++
  }
  return { suggestions, skipped, copy }
}
