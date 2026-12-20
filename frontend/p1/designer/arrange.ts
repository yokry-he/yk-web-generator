import { deviceStyle } from './canvasStyle'
import { ranges } from './inspector'
import { instanceLayout } from './instances'
import type { Command, DesignNode, Device, NodePatch, NodeStyle } from './model'
import { measureTransform, transformPatch } from './transform'

export interface ArrangeProps {
  nodes: DesignNode[]
  viewport?: HTMLElement
  device: Device
  zoom: number
  locked: boolean
  sources: ReadonlyMap<string, DesignNode>
}

export type ArrangeAction =
  | 'left'
  | 'center'
  | 'right'
  | 'top'
  | 'middle'
  | 'bottom'
  | 'horizontal'
  | 'vertical'
  | 'width'

interface Layer {
  node: DesignNode
  style: NodeStyle
  x: number
  y: number
  width: number
  height: number
}

function layout(node: DesignNode, { device, sources }: ArrangeProps) {
  if (node.kind !== 'instance') return deviceStyle(node, device)
  const source = sources.get(node.sourceId ?? '')
  return source && instanceLayout(node, source, device)
}

const locked = '选区或父图层已锁定'
const unavailable = '画布尚未就绪，请稍后重试'
const space = '父级可用空间不足'
const tooNarrow = '实测宽度小于父级的 1%'
export const needThree = '等距分布至少需要 3 个图层'

// 面板渲染只读模型，执行时再读取最新的布局，避免缩放和图片加载使尺寸过期。
export function arrangeIssue(props: ArrangeProps) {
  const { nodes, viewport, zoom } = props
  if (nodes.length < 2) return '请选择至少 2 个同级图层'
  if (props.locked || nodes.some((node) => node.locked)) return locked
  if (new Set(nodes.map((node) => node.id)).size !== nodes.length) return '选区中有重复图层'
  for (const node of nodes) {
    const style = layout(node, props)
    if (!style) return '找不到关联实例的源组件'
    if (style.position !== 'absolute') return '选区包含跟随弹性或网格布局的图层，仅支持绝对定位。'
  }
  if (!viewport || !Number.isFinite(zoom) || zoom <= 0) return unavailable
  return ''
}

function measure(props: ArrangeProps) {
  const sheet = props.viewport?.querySelector<HTMLElement>('.design-sheet')
  if (!sheet) return unavailable
  // 文档 ID 不一定是合法选择器。实例内部投影还可能重复源图层的 ID。
  const ids = new Set(props.nodes.map((node) => node.id))
  const elements = new Map<string, HTMLElement>()
  for (const el of sheet.querySelectorAll<HTMLElement>('[data-node-id]')) {
    const id = el.dataset.nodeId!
    if (!ids.has(id) || el.closest('.yk-instance-scope')) continue
    if (elements.has(id)) return unavailable
    elements.set(id, el)
  }
  const layers: Layer[] = []
  let parent: HTMLElement | null = null
  let width = 0
  let height = 0
  for (const node of props.nodes) {
    const el = elements.get(node.id)
    if (!el?.parentElement) return unavailable
    if (parent && el.parentElement !== parent) return '只能排列同一父级的图层'
    if (el.closest('[data-locked="true"]')) return locked
    if (el.closest('.yk-canvas-editing')) return '请先结束文字编辑'
    parent = el.parentElement
    const frame = measureTransform(sheet, el, props.zoom, true)
    if (!frame) return unavailable
    width = frame.widthBase
    height = frame.parent.height
    const { box } = frame
    const x = box.left - frame.parent.left
    const y = box.top - frame.parent.top
    if (![width, height, x, y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0)
      return '无法测量图层尺寸'
    layers.push({ node, style: layout(node, props)!, x, y, width: box.width, height: box.height })
  }
  return { layers, width, height }
}

// 50% 缩放时布局子像素舍入会放大，忽略微小差异，避免反复操作新增断点覆盖。
const epsilon = 0.05
const round = (value: number) => Math.round(value * 1000) / 1000
const alignment = { left: 0, center: 0.5, right: 1, top: 0, middle: 0.5, bottom: 1 }

function plan(layers: Layer[], width: number, height: number, action: ArrangeAction) {
  const vertical = action === 'vertical' || action === 'top' || action === 'middle' || action === 'bottom'
  const axis = vertical ? 'y' : 'x'
  const size = vertical ? 'height' : 'width'
  const limit = vertical ? height : width
  const largest = Math.max(...layers.map((layer) => layer[size]))
  const start = Math.min(...layers.map((layer) => layer[axis]))
  const end = Math.max(...layers.map((layer) => layer[axis] + layer[size]))
  const targets = new Map<Layer, number>()
  if (action === 'width') {
    if ((largest * 100) / width < ranges.width.min) return tooNarrow
    for (const layer of layers) {
      if (layer.style.maxWidth && largest > layer.style.maxWidth + epsilon) return '同宽将超过图层的最大宽度'
      if (layer.x < -epsilon || layer.x + largest > width + epsilon) return space
      targets.set(layer, largest)
    }
  } else if (action === 'horizontal' || action === 'vertical') {
    const gap = (end - start - layers.reduce((sum, layer) => sum + layer[size], 0)) / (layers.length - 1)
    if (gap < -epsilon) return '选区空间不足，请先拉开两端图层'
    let offset = start
    for (const layer of [...layers].sort((a, b) => a[axis] - b[axis])) {
      targets.set(layer, offset)
      offset += layer[size] + gap
    }
  } else {
    // 限制公共参考线而非逐层截断坐标，否则贴边时会破坏居中或末端对齐。
    const ratio = alignment[action]
    const min = largest * ratio
    const smallest = Math.min(...layers.map((layer) => layer[size]))
    const max = Math.min(limit - largest * (1 - ratio), vertical ? ranges.y.max + smallest * ratio : limit)
    if (min > max + epsilon) return space
    const guide = Math.max(min, Math.min(max, start + (end - start) * ratio))
    for (const layer of layers) targets.set(layer, guide - layer[size] * ratio)
  }

  const field: 'x' | 'y' | 'width' = action === 'width' ? 'width' : axis
  return { field, targets }
}

// 画布按剩余空间限制绝对定位宽度。受限图层向左移动后会自动变宽，需保持原实测尺寸。
function expandsOnMove(layer: Layer, target: number, width: number) {
  const { style } = layer
  return (
    target < layer.x - epsilon &&
    layer.x + layer.width >= width - epsilon &&
    (!style.maxWidth || style.maxWidth > layer.width + epsilon) &&
    (style.width === undefined || (style.width * width) / 100 > layer.width + epsilon)
  )
}

export function arrange(props: ArrangeProps, action: ArrangeAction): Command | string {
  const issue = arrangeIssue(props)
  if (issue) return issue
  if ((action === 'horizontal' || action === 'vertical') && props.nodes.length < 3) return needThree
  const measured = measure(props)
  if (typeof measured === 'string') return measured
  const { layers, width, height } = measured
  const result = plan(layers, width, height, action)
  if (typeof result === 'string') return result
  const { field, targets } = result
  const unit = field === 'y' ? 1 : width / 100
  const patches = new Map<string, NodePatch>()
  // 同选源与实例时先算源补丁，再判断实例是否仍需局部覆盖，最后按原选区顺序提交。
  const ordered = [
    ...layers.filter(({ node }) => node.kind !== 'instance'),
    ...layers.filter(({ node }) => node.kind === 'instance'),
  ]
  for (const layer of ordered) {
    const { node, style } = layer
    const target = targets.get(layer)!
    const remaining = field === 'y' ? height - layer.height : width - (field === 'x' ? layer.width : layer.x)
    const max = Math.min(remaining, ranges[field].max * unit)
    if (!Number.isFinite(target) || target < -epsilon || target > max + epsilon) return space
    const source = node.sourceId && props.sources.get(node.sourceId)
    const sourcePatch = source && patches.get(source.id)
    const effective =
      source && sourcePatch ? instanceLayout(node, { ...source, ...sourcePatch }, props.device) : style
    const changes: Pick<NodeStyle, 'x' | 'y' | 'width'> = {}
    if (Math.abs(target - layer[field]) > epsilon || effective[field] !== style[field]) {
      const bound = Math.floor((max / unit) * 1000) / 1000
      changes[field] = Math.max(ranges[field].min, Math.min(round(target / unit), bound))
    }
    if (field === 'x' && (expandsOnMove(layer, target, width) || effective.width !== style.width)) {
      if (layer.width / unit < ranges.width.min) return tooNarrow
      changes.width = Math.min(ranges.width.max, round(layer.width / unit))
    }
    const patch = transformPatch(node, props.device, changes, effective)
    if (patch) patches.set(node.id, patch)
  }
  const commands: Command[] = []
  for (const { node } of layers) {
    const patch = patches.get(node.id)
    if (patch) commands.push({ type: 'patch', id: node.id, patch })
  }
  return commands.length ? { type: 'batch', commands } : '所选图层已符合当前排列'
}
