import { deviceStyle } from './canvasStyle'
import { measuredSize } from './autoLayoutConstraints'
import type { Command, DesignNode, Device, NodeStyle } from './model'

interface Item {
  node: DesignNode
  style: NodeStyle
  x: number
  y: number
  width: number
  height: number
}

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n)))

// 只拟合按文档顺序排列、没有交叠的单行或单列。网格、换行和复杂选区沿用原轨道，
// 不为迎合坐标重排文档或改变键盘顺序。保留 freeX/Y 以便切回。
function fitFlow(style: NodeStyle, items: Item[], patch: (node: DesignNode, changes: NodeStyle) => void): NodeStyle {
  if (style.columns || items.some((i) => i.node.locked || i.style.position === 'absolute')) return {}
  const row = items.length > 1
    ? items.every((item, i) => !i || item.x >= items[i - 1].x + items[i - 1].width)
    : style.direction === 'row'
  if (!row && items.some((item, i) => i && item.y < items[i - 1].y + items[i - 1].height)) return {}

  const axis = row ? 'columnGap' : 'rowGap'
  const gaps = items.slice(1).map((item, index) => {
    const prev = items[index]
    return row
      ? item.x - prev.x - prev.width - (prev.style.marginRight ?? 0) - (item.style.marginLeft ?? 0)
      : item.y - prev.y - prev.height - (prev.style.marginBottom ?? 0) - (item.style.marginTop ?? 0)
  })
  const gap = gaps.length ? clamp(Math.min(...gaps), 120) : style[axis] ?? style.gap ?? 0
  const left = clamp(Math.min(...items.map((item) => item.x - (item.style.marginLeft ?? 0))), 160)
  const top = clamp(Math.min(...items.map((item) => item.y - (item.style.marginTop ?? 0))), 160)
  const changes: NodeStyle = {}
  if ((style.direction ?? 'column') !== (row ? 'row' : 'column')) changes.direction = row ? 'row' : 'column'
  if (style.wrap) changes.wrap = false
  if (style.justify && style.justify !== 'start') changes.justify = 'start'
  if (style.align && style.align !== 'start') changes.align = 'start'
  if ((style[axis] ?? style.gap ?? 0) !== gap) changes[axis] = gap
  if ((style.paddingLeft ?? style.padding ?? 0) !== left) changes.paddingLeft = left
  if ((style.paddingTop ?? style.padding ?? 0) !== top) changes.paddingTop = top
  // 不等距的余量由各自的前边距承担，统一间距仍可在面板里调节。
  for (const [i, item] of items.entries()) {
    const prev = items[i - 1]
    const x = row && prev ? prev.x + prev.width + (prev.style.marginRight ?? 0) + gap : left
    const y = !row && prev ? prev.y + prev.height + (prev.style.marginBottom ?? 0) + gap : top
    const marginLeft = clamp(item.x - x, 320)
    const marginTop = clamp(item.y - y, 320)
    const delta: NodeStyle = {}
    if (marginLeft !== (item.style.marginLeft ?? 0)) delta.marginLeft = marginLeft
    if (marginTop !== (item.style.marginTop ?? 0)) delta.marginTop = marginTop
    if (item.style.self && item.style.self !== 'auto' && item.style.self !== 'start') delta.self = 'start'
    if (Object.keys(delta).length) patch(item.node, delta)
  }
  return changes
}

export function layoutConversion(node: DesignNode, device: Device, layer?: HTMLElement): Command | undefined {
  if (!layer || node.kind !== 'section' || node.locked || node.id !== layer.dataset.nodeId || !node.children.length)
    return
  const style = deviceStyle(node, device)
  if (!!style.freeLayout !== (layer.dataset.flow === 'free')) return
  const elements = new Map(Array.from(layer.children, (el) => {
    const item = el as HTMLElement
    return [item.dataset.nodeId, item] as const
  }))
  const items: Item[] = []
  for (const child of node.children) {
    const el = elements.get(child.id)
    if (!el || el.offsetParent !== layer || !el.offsetWidth || !el.offsetHeight) return
    // offset 坐标以定位父级边框内沿为原点，不含画布 zoom 和图层旋转。
    items.push({
      node: child, style: deviceStyle(child, device),
      x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight,
    })
  }
  const key = device === 'desktop' ? 'style' : device
  const commands: Command[] = []
  function patch(item: DesignNode, changes: NodeStyle) {
    commands.push({ type: 'patch', id: item.id, patch: { [key]: { ...item[key], ...changes } } })
  }
  if (style.freeLayout) {
    patch(node, { ...fitFlow(style, items, patch), freeLayout: false })
  } else {
    for (const item of items) {
      if (item.node.locked) continue
      const changes: NodeStyle = { freeX: clamp(item.x, 3200), freeY: clamp(item.y, 3200) }
      // 脱离网格和弹性流后，原来的轨道宽度和伸展份额不再存在。
      if (item.style.widthMode !== 'fixed' && item.style.widthMode !== 'hug' && item.style.position !== 'absolute') {
        changes.widthMode = 'fixed'
        changes.widthPx = Math.min(item.width, 3200)
      }
      // 自由定位的填充高度会延伸到容器底边，不能继续使用原本与同级分摊的填充模式。
      if (item.style.heightMode === 'fill' && item.style.position !== 'absolute') {
        if (item.height > 3200) return
        changes.heightMode = 'fixed'
        changes.heightPx = item.height
      }
      patch(item.node, changes)
    }
    // 自由布局的子层不再参与固有尺寸计算，先锁住原本靠内容撑开的轴。
    const size = measuredSize(layer, style.widthMode === 'hug', style.heightMode === 'hug')
    if (!size) return
    const changes: NodeStyle = { freeLayout: true, ...size }
    if ((!style.heightMode || style.heightMode === 'auto') && layer.offsetHeight > (style.minHeight ?? 0))
      changes.minHeight = Math.min(layer.offsetHeight, 1600)
    patch(node, changes)
  }
  if (commands.length > 1000) return
  return { type: 'batch', commands }
}
