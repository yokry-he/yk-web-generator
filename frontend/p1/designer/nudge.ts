import { deviceStyle } from './canvasStyle'
import { ranges } from './inspector'
import { instanceLayout } from './instances'
import type { Command, DesignNode, Device, NodeStyle } from './model'
import { transformPatch } from './transform'

interface NudgeSelection {
  nodes: readonly DesignNode[]
  device: Device
  sources: ReadonlyMap<string, DesignNode>
  widthBase: number
}

// undefined 表示不适用，方向键仍归浏览器；null 表示选区已到边界，不滚动画布也不写历史。
export function nudge(
  { nodes, device, sources, widthBase }: NudgeSelection,
  axis: 'x' | 'y',
  pixels: number,
): Command | null | undefined {
  if (!nodes.length || !Number.isFinite(widthBase) || widthBase <= 0 || !Number.isFinite(pixels)) return
  const ids = new Set(nodes.map((node) => node.id))
  if (ids.size !== nodes.length) return

  // 与移动手柄一致，限制坐标而不是外框。用模型值累加，避免从缩放后的 DOM 反读时逐层漂移。
  const { min, max } = ranges[axis]
  let delta = axis === 'x' ? (pixels * 100) / widthBase : pixels
  const layers: { node: DesignNode; style: NodeStyle; start: number }[] = []
  for (const node of nodes) {
    if (node.locked) return
    const source = node.kind === 'instance' ? sources.get(node.sourceId ?? '') : undefined
    if (node.kind === 'instance' && !source) return
    const style = source ? instanceLayout(node, source, device) : deviceStyle(node, device)
    if (style.position !== 'absolute') return
    // 源和实例同时移动时，继承轴已随源平移，不能给实例额外写入局部覆盖。
    if (source && ids.has(source.id) && deviceStyle(node, device)[axis] === undefined) continue
    const start = style[axis] ?? 0
    if (!Number.isFinite(start) || start < min || start > max) return
    delta = Math.max(min - start, Math.min(max - start, delta))
    layers.push({ node, style, start })
  }
  if (!layers.length) return
  if (!delta) return null
  const commands: Command[] = []
  for (const { node, style, start } of layers) {
    // 只消除浮点尾差，避免每次按键都把不足千分之一的百分比截掉。
    const value = Number((start + delta).toFixed(9))
    const patch = transformPatch(node, device, { [axis]: value }, style)
    if (!patch) return null
    commands.push({ type: 'patch', id: node.id, patch })
  }
  return nodes.length === 1 ? commands[0] : { type: 'batch', commands }
}
