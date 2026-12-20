import { deviceStyle, fixedSize, instancePlacement } from './canvasStyle'
import { ranges } from './inspector'
import { instanceLayout } from './instances'
import type { Command, DesignNode, Device, NodePatch, NodeStyle } from './model'
import { positionLimit } from './snapping'
import { measureTransform, transformPatch } from './transform'

export interface ArrangeProps {
  nodes: DesignNode[]
  viewport?: HTMLElement
  device: Device
  zoom: number
  locked: boolean
  free?: boolean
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

function layout(node: DesignNode, { device, sources, free }: ArrangeProps, sourcePatch?: NodePatch) {
  if (node.kind !== 'instance') return deviceStyle(node, device)
  const original = sources.get(node.sourceId ?? '')
  if (!original) return
  const source = sourcePatch ? { ...original, ...sourcePatch } : original
  const outer = instanceLayout(node, source, device)
  return free ? instancePlacement(outer, node, source, device) : outer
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
    if (!props.free && style.position !== 'absolute') return '选区包含跟随弹性或网格布局的图层，仅支持绝对定位或自由布局子项。'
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
  let maxX = 0
  let maxY = 0
  for (const node of props.nodes) {
    const el = elements.get(node.id)
    if (!el?.parentElement) return unavailable
    if (parent && el.parentElement !== parent) return '只能排列同一父级的图层'
    if (el.closest('[data-locked="true"]')) return locked
    if (el.closest('.yk-canvas-editing')) return '请先结束文字编辑'
    parent = el.parentElement
    const frame = measureTransform(sheet, el, props.zoom, true)
    // 切换断点时画布可能仍显示上一端，不能把自由坐标写成百分比或反过来。
    if (!frame || !!frame.free !== !!props.free) return unavailable
    width = frame.widthBase
    height = frame.parent.height
    maxX = positionLimit(frame, 'x')
    maxY = positionLimit(frame, 'y')
    const { box } = frame
    const x = box.left - frame.parent.left
    const y = box.top - frame.parent.top
    if (![width, height, x, y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0)
      return '无法测量图层尺寸'
    layers.push({ node, style: layout(node, props)!, x, y, width: box.width, height: box.height })
  }
  return { layers, width, height, maxX, maxY }
}

// 50% 缩放时布局子像素舍入会放大，忽略微小差异，避免反复操作新增断点覆盖。
const epsilon = 0.05
const round = (value: number) => Math.round(value * 1000) / 1000
const alignment = { left: 0, center: 0.5, right: 1, top: 0, middle: 0.5, bottom: 1 }

type Measurement = Exclude<ReturnType<typeof measure>, string>

function plan({ layers, width, height, maxX, maxY }: Measurement, action: ArrangeAction) {
  const vertical = action === 'vertical' || action === 'top' || action === 'middle' || action === 'bottom'
  const axis = vertical ? 'y' : 'x'
  const size = vertical ? 'height' : 'width'
  const limit = vertical ? height : width
  const positionMax = vertical ? maxY : maxX
  const largest = Math.max(...layers.map((layer) => layer[size]))
  const start = Math.min(...layers.map((layer) => layer[axis]))
  const end = Math.max(...layers.map((layer) => layer[axis] + layer[size]))
  const targets = new Map<Layer, number>()
  if (action === 'width') {
    if ((largest * 100) / width < ranges.width.min &&
      layers.some((layer) => !pixelWidth(layer.style) && largest - layer.width > epsilon)) return tooNarrow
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
    const max = Math.min(limit - largest * (1 - ratio), positionMax + smallest * ratio)
    if (min > max + epsilon) return space
    const guide = Math.max(min, Math.min(max, start + (end - start) * ratio))
    for (const layer of layers) targets.set(layer, guide - layer[size] * ratio)
  }

  const field: 'x' | 'y' | 'width' = action === 'width' ? 'width' : axis
  return { field, targets, positionMax }
}

function pixelWidth(style: NodeStyle) {
  return !!style.widthMode && style.widthMode !== 'percent'
}

function widthChanged(before: NodeStyle, after: NodeStyle) {
  if (before.widthMode !== after.widthMode) return true
  if (before.widthMode === 'fixed') return before.widthPx !== after.widthPx
  return !pixelWidth(before) && before.width !== after.width
}

// 画布按剩余空间限制绝对定位宽度。受限图层向左移动后会自动变宽，需保持原实测尺寸。
function expandsOnMove(layer: Layer, target: number, width: number) {
  const { style } = layer
  const requested = style.widthMode === 'fixed' ? (style.widthPx ?? fixedSize.widthPx)
    : pixelWidth(style) || style.width === undefined ? width : (style.width * width) / 100
  return (
    target < layer.x - epsilon &&
    layer.x + layer.width >= width - epsilon &&
    (!style.maxWidth || style.maxWidth > layer.width + epsilon) &&
    requested > layer.width + epsilon
  )
}

// 与手柄共用写入规则。适应内容和填充只在确实需要改宽时转固定，原百分比仍可切回。
function setWidth(changes: NodeStyle, style: NodeStyle, target: number, width: number, available: number) {
  const pixels = pixelWidth(style)
  const unit = pixels ? 1 : width / 100
  const value = target / unit
  if (value < 1) return pixels ? '固定宽度不能小于 1px' : tooNarrow
  if (pixels && value > 3200) return '固定宽度不能超过 3200px'
  const bound = Math.floor((available / unit) * 1000) / 1000
  changes[pixels ? 'widthPx' : 'width'] = Math.max(1, Math.min(round(value), bound, pixels ? 3200 : ranges.width.max))
}

export function arrange(props: ArrangeProps, action: ArrangeAction): Command | string {
  const issue = arrangeIssue(props)
  if (issue) return issue
  if ((action === 'horizontal' || action === 'vertical') && props.nodes.length < 3) return needThree
  const measured = measure(props)
  if (typeof measured === 'string') return measured
  const { layers, width, height } = measured
  const result = plan(measured, action)
  if (typeof result === 'string') return result
  const { field, targets, positionMax } = result
  const patches = new Map<string, NodePatch>()
  // 同选源与实例时先算源补丁，再判断实例是否仍需局部覆盖，最后按原选区顺序提交。
  const ordered = [
    ...layers.filter(({ node }) => node.kind !== 'instance'),
    ...layers.filter(({ node }) => node.kind === 'instance'),
  ]
  for (const layer of ordered) {
    const { node, style } = layer
    const target = targets.get(layer)!
    const sourcePatch = node.sourceId && patches.get(node.sourceId)
    const effective = sourcePatch ? layout(node, props, sourcePatch)! : style
    const changes: NodeStyle = {}
    const changed = Math.abs(target - layer[field]) > epsilon
    if (field !== 'width') {
      const key = props.free ? (field === 'x' ? 'freeX' : 'freeY') : field
      const unit = key === 'x' ? width / 100 : 1
      const max = Math.min(positionMax, field === 'x' ? width - layer.width : height - layer.height)
      if (!Number.isFinite(target) || target < -epsilon || target > max + epsilon) return space
      if (changed || effective[key] !== style[key]) {
        const bound = Math.floor((max / unit) * 1000) / 1000
        changes[key] = Math.max(0, Math.min(round(target / unit), bound))
      }
      // 纵向填充随 top 改变高度，移动后须保持本次排列所用的外框。
      if (field === 'y' && style.heightMode === 'fill' && (changed || effective.heightMode !== 'fill')) {
        if (layer.height < 1 || layer.height > 3200) return '固定高度须在 1 至 3200px 之间'
        changes.heightPx = round(layer.height)
      }
    }
    const resize = field === 'width' && changed
    const keepWidth = field === 'x' && expandsOnMove(layer, target, width)
    if (resize || keepWidth || widthChanged(style, effective)) {
      const available = width - (field === 'x' ? target : layer.x)
      const error = setWidth(changes, effective, resize ? target : layer.width, width, available)
      if (error) return error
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
