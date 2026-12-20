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
  if (issue.kind === 'small-text') {
    if (issue.fontSize > 0 && issue.fontSize < 12)
      return { summary: `正文字号：${issue.fontSize} → 12 px`, style: { fontSize: 12 } }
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
  const resizeText = issue.kind === 'hierarchy' || issue.kind === 'small-text'
  if (resizeText && (node.kind !== (issue.kind === 'hierarchy' ? 'heading' : 'text') ||
    bound('fontSize') || style.heightMode === 'fixed')) return
  if (issue.kind === 'consistency' && (node.kind !== 'button' || bound('radius') ||
    corners.some((corner) => bound(corner) || style[corner] != null))) return
  for (let parent = layer.parent; parent; parent = parent.parent) {
    const parentStyle = deviceStyle(parent.node, issue.device)
    if (resizeText && parentStyle.heightMode === 'fixed') return
    if (parentStyle.freeLayout) return { change: undefined }
  }
  return { change: changeFor(node, issue) }
}

export function previewRepairs(doc: DesignDoc, page: DesignPage, issues: readonly LayoutIssue[]) {
  if (!issues.length || !doc.pages.includes(page)) return
  const device = issues[0].device
  const field = device === 'desktop' ? 'style' : device
  const layers = indexLayers(page.nodes)
  const edits = new Map<string, NodeStyle>()
  const rows: { issue: LayoutIssue; summary: string }[] = []
  for (const issue of issues) {
    if (issue.device !== device) return
    const change = layoutActions(layers, issue)?.change
    if (!change) return
    // 同层可同时修复多个属性；同一字段被重复提议时整批拒绝，不能依赖勾选顺序覆盖。
    const delta = edits.get(issue.id) ?? {}
    if (Object.keys(change.style).some((key) => Object.hasOwn(delta, key))) return
    edits.set(issue.id, { ...delta, ...change.style })
    rows.push({ issue, summary: change.summary })
  }
  // 引擎按端替换整个样式对象。每层仅生成一个补丁，保留本端覆盖且不固化继承值。
  const commands: Command[] = []
  for (const [id, delta] of edits) {
    const node = layers.get(id)!.node
    commands.push({ type: 'patch', id, patch: { [field]: { ...node[field], ...delta } } })
  }
  const command: Command = rows.length === 1 ? commands[0] : { type: 'batch', commands }
  const draft = applyCommand(doc, page.id, command)
  if (draft !== doc) return { doc, page, rows, ids: [...edits.keys()], command, draft }
}

export function previewRepair(doc: DesignDoc, page: DesignPage, issue: LayoutIssue) {
  const proposal = previewRepairs(doc, page, [issue])
  if (proposal) return { ...proposal, ...proposal.rows[0] }
}
