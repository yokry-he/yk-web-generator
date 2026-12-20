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
  'small-target': '点击区域过小',
  'missing-image': '图片缺失',
  'missing-source': '组件源缺失',
}

export interface LayoutIssue {
  id: string
  label: string
  kind: keyof typeof issueTitles
  detail: string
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

// 只在打开或复检时读一次当前断点，不滚动画布、不写样式、不创建预览副本。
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
  function report({ id, label }: Target, kind: LayoutIssue['kind'], detail: string) {
    issues.push({ id, label, kind, detail })
  }

  function visit(parent: HTMLElement, bounds: Box, nodes?: DesignNode[], instance?: Target) {
    const local = new Map(nodes?.map((node) => [node.id, node]))
    const siblings: Layer[] = []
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
        const outside = boundary(box, bounds)
        if (outside) report(target, 'bounds', '超出' + (parent === surface ? '画布' : '父容器') + outside)
        if (!el.classList.contains('yk-canvas-divider')) {
          siblings.push({ ...target, ...box, absolute: css.position === 'absolute' })
        }
        if (copy?.textContent) {
          const issue = textIssue(el, css, copy)
          if (issue) report(target, issue, issue === 'clipped' ? '部分文字被裁剪' : '文字超出排版区域')
        }
        if (el.classList.contains('yk-canvas-button')) {
          const disabled = node && deviceStyle(node, device).buttonMode === 'disabled'
          const width = Number(box.width.toFixed(1))
          const height = Number(box.height.toFixed(1))
          if (!disabled && el.dataset.buttonState !== 'disabled' && Math.min(width, height) < 24) {
            report(target, 'small-target', width + ' × ' + height + ' px，建议至少 24 × 24 px')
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
      if (section) visit(el, box, node?.children, instance)
      if (linked) {
        const inner = el.querySelector<HTMLElement>('.yk-instance-surface')
        if (inner) visit(inner, box, undefined, instance ?? target)
        else if (el.querySelector('.yk-canvas-missing')) report(target, 'missing-source', '找不到关联的源组件')
      }
    }
    for (const [item, other] of overlaps(siblings)) {
      report(item, 'overlap', '与「' + other.label + '」大面积重叠')
    }
  }
  visit(surface, canvas, page.nodes)
  return { issues, checked }
}
