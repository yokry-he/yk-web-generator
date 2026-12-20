import { corners } from './appearance'
import { deviceStyle } from './canvasStyle'
import { applyCommand } from './engine'
import { indexLayers } from './layerMove'
import type { LayoutIssue } from './layoutAudit'
import { contrastLabel, contrastRatio, readableInk } from './layoutAuditDesign'
import type { Command, DesignDoc, DesignNode, DesignPage, NodeStyle } from './model'
import { selectionIssue } from './selectionQuickAi'

interface Change {
  summary: string
  style: NodeStyle
}

function changeFor(node: DesignNode, issue: LayoutIssue): Change | undefined {
  const { device, kind, size } = issue
  const style = deviceStyle(node, device)
  if (style.freeLayout || style.position === 'absolute' || style.rotation || style.lockAspect) return
  if (issue.kind === 'contrast') {
    const { ink, paper, minimum } = issue
    const color = readableInk(ink, paper, minimum)
    if (color) return {
      summary: `文字色：${ink} → ${color}，对比度 ${contrastLabel(contrastRatio(ink, paper))} → ${contrastLabel(contrastRatio(color, paper))}`,
      style: { color },
    }
    return
  }
  if (issue.kind === 'hierarchy') {
    const fontSize = Math.max(16, Math.ceil(issue.body) + 4)
    if (fontSize > issue.heading && fontSize <= 26)
      return { summary: `标题字号：${issue.heading} → ${fontSize} px`, style: { fontSize } }
    return
  }
  if (issue.kind === 'consistency') {
    const radius = issue.common
    if (Math.abs(radius - issue.radius) >= 4 && radius >= 0 && radius <= 200)
      return { summary: `圆角：${issue.radius} → ${radius} px`, style: { radius } }
    return
  }
  // 只调整联动值，不折叠分轴或分边设置，也不能用本端覆盖绕开令牌。
  if (node.kind === 'section' && style.heightMode !== 'fixed') {
    if (kind === 'gap' && style.gap && style.rowGap == null && style.columnGap == null &&
      !node.tokenRefs?.some((ref) => ref.field === 'gap')) {
      const gap = { mobile: 16, tablet: 24, desktop: 32 }[device]
      if (style.gap > gap) return { summary: `间距：${style.gap} → ${gap} px`, style: { gap } }
    }
    if (kind === 'padding' && style.padding && style.paddingLeft == null && style.paddingRight == null &&
      style.paddingTop == null && style.paddingBottom == null &&
      !node.tokenRefs?.some((ref) => ref.field === 'padding')) {
      const padding = { mobile: 16, tablet: 20, desktop: 24 }[device]
      if (style.padding > padding)
        return { summary: `四边内边距：${style.padding} → ${padding} px`, style: { padding } }
    }
  }
  if ((kind === 'clipped' || kind === 'overflow') && issue.verticalOverflow &&
    (node.kind === 'heading' || node.kind === 'text') && style.heightMode === 'fixed')
    return { summary: '高度：固定 → 自适应内容', style: { heightMode: 'hug' } }
  if (kind !== 'small-target' || node.kind !== 'button' || !size || style.buttonMode === 'disabled') return
  const next: NodeStyle = {}
  const changes: string[] = []
  if (size.width < 24) {
    if (style.widthMode !== 'fixed' || (style.widthPx ?? 24) >= 24 || (style.maxWidth && style.maxWidth < 24))
      return
    next.widthPx = 24
    changes.push(`宽度：${style.widthPx} → 24 px`)
  }
  if (size.height < 24) {
    if (style.heightMode === 'fixed') {
      if ((style.heightPx ?? 24) >= 24) return
      next.heightPx = 24
      changes.push(`高度：${style.heightPx} → 24 px`)
    } else {
      if ((style.minHeight ?? 0) >= 24) return
      next.minHeight = 24
      changes.push(`最小高度：${style.minHeight ?? 0} → 24 px`)
    }
  }
  if (changes.length) return { summary: changes.join('、'), style: next }
}

export function layoutActions(layers: ReturnType<typeof indexLayers>, issue: LayoutIssue) {
  const layer = layers.get(issue.id)
  if (!layer || selectionIssue([layer.node], layers) || layer.node.textRuns?.length ||
    issue.kind === 'missing-image' || issue.kind === 'missing-source') return
  const node = layer.node
  const style = deviceStyle(node, issue.device)
  const bound = (field: keyof NodeStyle) => node.tokenRefs?.some((ref) => ref.field === field)
  // 设计审查不提供绕开单项绑定的 AI 入口，也不改写按钮状态色或独立四角。
  if (issue.kind === 'contrast' && (bound('color') || !['heading', 'text', 'button'].includes(node.kind) ||
    (node.kind === 'button' && (style.buttonMode === 'disabled' || style.buttonMode === 'selected' ||
      style.hoverBackground || style.selectedBackground)))) return
  if (issue.kind === 'hierarchy' && (node.kind !== 'heading' || bound('fontSize') || style.heightMode === 'fixed')) return
  if (issue.kind === 'consistency' && (node.kind !== 'button' || bound('radius') ||
    corners.some((corner) => bound(corner) || style[corner] != null))) return
  for (let parent = layer.parent; parent; parent = parent.parent) {
    const parentStyle = deviceStyle(parent.node, issue.device)
    if (issue.kind === 'hierarchy' && parentStyle.heightMode === 'fixed') return
    if (parentStyle.freeLayout) return { change: undefined }
  }
  return { change: changeFor(node, issue) }
}

export function previewRepair(doc: DesignDoc, page: DesignPage, issue: LayoutIssue) {
  if (!doc.pages.includes(page)) return
  const layers = indexLayers(page.nodes)
  const change = layoutActions(layers, issue)?.change
  if (!change) return
  const node = layers.get(issue.id)!.node
  const field = issue.device === 'desktop' ? 'style' : issue.device
  // 引擎按端替换整个样式对象。只合并本端覆盖，不把桌面继承值固化到小屏。
  const command: Command = {
    type: 'patch', id: node.id, patch: { [field]: { ...node[field], ...change.style } },
  }
  const draft = applyCommand(doc, page.id, command)
  if (draft !== doc) return { doc, page, issue, command, draft, summary: change.summary }
}
