import { deviceStyle, labels } from './canvasStyle'
import { overlaps, type LayerBox } from './layoutAuditGeometry'
import type { DesignNode, DesignPage, Device } from './model'

export interface LayoutAuditInput {
  page: DesignPage
  device: Device
  viewport?: HTMLElement
  zoom: number
}

export const issueTitles = {
  bounds: '图层越界',
  clipped: '文字截断',
  overflow: '文字溢出',
  overlap: '疑似重叠',
  gap: '间距过大',
  padding: '内边距过大',
  'small-target': '点击区域过小',
  'missing-image': '图片缺失',
  'missing-source': '组件源缺失',
}

// 建议可作为局部重设计的初始指令，不带图层名、原文或关联对象。
const suggestions: Record<keyof typeof issueTitles, string> = {
  bounds: '收窄图层或调整偏移，让内容留在父级范围内。',
  clipped: '放开固定高度，或调小字号和行高，让文字完整显示。',
  overflow: '为文字留出换行空间，检查字号与容器尺寸。',
  overlap: '调整定位或拉开间距，避免遮挡相邻内容。',
  gap: '减少留白，适当缩小同级内容的间距。',
  padding: '减小左右内边距，为内容留出更多宽度。',
  'small-target': '增大按钮内边距，或放宽固定宽高限制。',
  'missing-image': '在素材库中重新选择可用的图片。',
  'missing-source': '检查组件来源，重新插入有效实例。',
}

export interface LayoutIssue {
  id: string
  label: string
  kind: keyof typeof issueTitles
  detail: string
  device: Device
  suggestion: string
  size?: { width: number; height: number }
  verticalOverflow?: boolean
}

interface Target {
  id: string
  label: string
}

type Box = Omit<LayerBox, 'absolute'>
type Layer = LayerBox & Target

function boundary(box: Box, parent: Box) {
  const sides = [
    ['左', parent.left - box.left],
    ['右', box.left + box.width - parent.left - parent.width],
    ['上', parent.top - box.top],
    ['下', box.top + box.height - parent.top - parent.height],
  ] as const
  return sides
    .filter(([, n]) => n > 1)
    .map(([side, n]) => side + '侧 ' + Math.round(n) + ' px')
    .join('、')
}

function missingImage(el: HTMLElement) {
  if (el.querySelector('.yk-canvas-missing, .widget-placeholder')) return true
  const img = el.querySelector<HTMLImageElement>('.yk-canvas-photo, .widget-photo')
  return img?.complete && !img.naturalWidth
}

function textIssue(el: HTMLElement, css: CSSStyleDeclaration, copy: HTMLElement) {
  // client/scroll 已是逻辑像素。只测文案和明确裁剪它的图层，避开编辑标记与嵌入区的滚动条。
  const text = getComputedStyle(copy)
  const clips = (mode: string) => mode === 'hidden' || mode === 'clip'
  let overflow = false
  for (const axis of ['X', 'Y'] as const) {
    const client = axis === 'X' ? 'clientWidth' : 'clientHeight'
    const scroll = axis === 'X' ? 'scrollWidth' : 'scrollHeight'
    const mode = text[`overflow${axis}`] || text.overflow
    const cut = clips(css[`overflow${axis}`] || css.overflow)
    if (cut && el[scroll] > el[client] + 1) return 'clipped'
    // 固定高度下文案可能撑出图层，但文案自身仍按内容自然增高。
    if (axis === 'Y' && el.dataset.heightMode === 'fixed' && el[client] && el[scroll] > el[client] + 1)
      overflow = true
    if (copy[client] && copy[scroll] > copy[client] + 1) {
      if (clips(mode) || cut) return 'clipped'
      if (!mode || mode === 'visible') overflow = true
    }
  }
  if (overflow) return 'overflow'
}

function short(value: string) {
  const chars = Array.from(value.trim().replace(/\s+/g, ' '))
  return chars.length > 32 ? chars.slice(0, 32).join('') + '…' : chars.join('')
}

// 只读取当前断点，不滚动画布、不写样式、不创建预览副本。
export function auditLayout({ viewport, page, device, zoom }: LayoutAuditInput) {
  const surface = viewport?.querySelector<HTMLElement>('.yk-canvas-design')
  if (!surface || !Number.isFinite(zoom) || zoom <= 0) return null
  const scale = zoom / 100
  function measure(el: HTMLElement): Box {
    const r = el.getBoundingClientRect()
    return { left: r.left / scale, top: r.top / scale, width: r.width / scale, height: r.height / scale }
  }
  const canvas = measure(surface)
  if (!(canvas.width > 0 && canvas.height > 0)) return null
  let checked = 0
  const issues: LayoutIssue[] = []
  function report(
    { id, label }: Target, kind: LayoutIssue['kind'], detail: string,
    evidence?: Pick<LayoutIssue, 'size' | 'verticalOverflow'>,
  ) {
    issues.push({ id, label, kind, detail, device, suggestion: suggestions[kind], ...evidence })
  }

  function spacing(target: Target, el: HTMLElement, css: CSSStyleDeclaration, width: number, count: number) {
    // 只提示实际参与排版的轴。用渲染值识别令牌、容器自动堆叠及分轴覆盖。
    const flow = el.dataset.flow
    if (!count || flow === 'free' || width <= 0) return
    const px = (value: string) => Number.parseFloat(value) || 0
    const inset = px(css.paddingLeft) + px(css.paddingRight)
    if (inset >= 64 && inset >= width / 3)
      report(target, 'padding', '左右内边距合计 ' + Math.round(inset) + ' px，占容器宽度至少三分之一')
    if (count < 2) return
    const columns = Number(el.dataset.columns) || 1
    const horizontal = flow === 'row' || (flow === 'grid' && columns > 1)
    const vertical = flow !== 'row' && (flow !== 'grid' || count > columns)
    const gap = Math.max(horizontal ? px(css.columnGap) : 0, vertical ? px(css.rowGap) : 0)
    if (gap > { mobile: 48, tablet: 64, desktop: 96 }[device])
      report(target, 'gap', '同级内容间距 ' + Math.round(gap) + ' px')
  }

  function visit(parent: HTMLElement, bounds: Box, nodes?: DesignNode[], instance?: Target) {
    const local = new Map(nodes?.map((node) => [node.id, node]))
    const siblings: Layer[] = []
    let flowCount = 0
    for (const el of Array.from(parent.children)) {
      if (!(el instanceof HTMLElement) || !el.classList.contains('yk-canvas-node')) continue
      const node = local.get(el.dataset.nodeId ?? '')
      if ((!node && !instance) || node?.hidden || el.classList.contains('yk-canvas-editing')) continue
      const css = getComputedStyle(el)
      if (css.display === 'none' || css.visibility === 'hidden' || css.opacity === '0') continue

      const box = measure(el)
      const section = el.classList.contains('yk-canvas-section')
      const linked = el.classList.contains('yk-canvas-instance')
      const copy = !section && !linked ? el.querySelector<HTMLElement>('.yk-canvas-copy') : null
      const name = short(
        node?.name || node?.customText || copy?.textContent || node?.text || el.dataset.label || '',
      )
      const target = instance
        ? { id: instance.id, label: instance.label + ' / ' + name }
        : { id: node!.id, label: name || labels[node!.kind] }
      if (box.width > 0 && box.height > 0) {
        if (!instance) checked++
        if (css.position !== 'absolute') flowCount++
        const outside = boundary(box, bounds)
        if (outside) report(target, 'bounds', '超出' + (parent === surface ? '画布' : '父容器') + outside)
        if (!el.classList.contains('yk-canvas-divider')) {
          siblings.push({ ...target, ...box, absolute: css.position === 'absolute' })
        }
        if (copy?.textContent) {
          const issue = textIssue(el, css, copy)
          if (issue) report(target, issue, issue === 'clipped' ? '部分文字被裁剪' : '文字超出排版区域', {
            verticalOverflow: el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1,
          })
        }
        if (el.classList.contains('yk-canvas-button')) {
          const disabled = node && deviceStyle(node, device).buttonMode === 'disabled'
          const width = Number(box.width.toFixed(1))
          const height = Number(box.height.toFixed(1))
          if (!disabled && el.dataset.buttonState !== 'disabled' && Math.min(width, height) < 24) {
            report(target, 'small-target', width + ' × ' + height + ' px，建议至少 24 × 24 px', {
              size: { width, height },
            })
          }
        }
        if (
          (el.classList.contains('yk-canvas-image') || el.classList.contains('yk-canvas-widget')) &&
          missingImage(el)
        ) {
          report(target, 'missing-image', '未设置图片或图片加载失败')
        }
      }
      // 全绝对定位的容器可能没有流式高度，仍需检查子项。实例内按 DOM 走，不用源 ID 回查本页。
      if (section) {
        const count = visit(el, box, node?.children, instance)
        spacing(target, el, css, box.width, count)
      }
      if (linked) {
        const inner = el.querySelector<HTMLElement>('.yk-instance-surface')
        if (inner) visit(inner, box, undefined, instance ?? target)
        else if (el.querySelector('.yk-canvas-missing')) report(target, 'missing-source', '找不到关联的源组件')
      }
    }
    for (const [item, other] of overlaps(siblings)) {
      report(item, 'overlap', '与「' + other.label + '」大面积重叠')
    }
    return flowCount
  }
  visit(surface, canvas, page.nodes)
  return { issues, checked, width: canvas.width }
}
