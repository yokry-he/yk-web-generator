import { corners } from './appearance'
import { protectedLayout } from './autoLayout'
import { deviceStyle } from './canvasStyle'
import { applyCommand } from './engine'
import { indexLayers } from './layerMove'
import type { LayoutIssue } from './layoutAudit'
import { contrastLabel, contrastRatio, readableInk } from './layoutAuditDesign'
import { linkEditable, linkOptions, linkProblem } from './layoutAuditLinks'
import { actionNames, blurArea, blurThreshold, type FlowFinding } from './layoutAuditQuality'
import type { Command, DesignDoc, DesignNode, DesignPage, NodePatch, NodeStyle } from './model'
import { selectionIssue } from './selectionQuickAi'

interface Change {
  summary: string
  style: NodeStyle
}

function protectedBranch(node: DesignNode): boolean {
  const style = deviceStyle(node, 'mobile')
  return protectedLayout(node, 'mobile') || !!node.sourceId || !!style.rotation ||
    style.position === 'sticky' || node.children.some(protectedBranch)
}

function changeFor(node: DesignNode, issue: LayoutIssue): Change | undefined {
  const { device, kind, size } = issue
  const style = deviceStyle(node, device)
  if (style.freeLayout || style.position === 'absolute' || style.rotation || style.lockAspect) return
  if (issue.kind === 'mobile-row') {
    if (device !== 'mobile' || !(issue.rowOverflow && issue.rowOverflow > 1) || node.kind !== 'section' ||
      node.children.length < 2 || style.direction !== 'row' || style.wrap || style.columns ||
      style.heightMode === 'fixed' || style.heightMode === 'fill' || style.widthMode === 'hug' ||
      style.aspectRatio || protectedBranch(node)) return
    return { summary: `横排：不换行 → 自动换行（原溢出 ${issue.rowOverflow} px）`, style: { wrap: true } }
  }
  if (issue.kind === 'tight-lines') {
    const value = issue.lineHeight
    if (value >= 1 && value < 1.2 && style.lineHeight != null && Math.abs(style.lineHeight - value) < 0.001)
      return { summary: `正文行高：${value} → 1.5 倍`, style: { lineHeight: 1.5 } }
    return
  }
  if (issue.kind === 'contrast' || issue.kind === 'hover-contrast' || issue.kind === 'selected-contrast') {
    const { ink, paper, minimum } = issue
    const color = readableInk(ink, paper, minimum)
    const field = kind === 'hover-contrast' ? 'hoverColor' : kind === 'selected-contrast' ? 'selectedColor' : 'color'
    if (color) return {
      summary: `文字色：${ink} → ${color}，对比度 ${contrastLabel(contrastRatio(ink, paper))} → ${contrastLabel(contrastRatio(color, paper))}`,
      style: { [field]: color },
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
    if ((kind === 'gap' || kind === 'irregular-gap') && style.gap && style.rowGap == null && style.columnGap == null &&
      !node.tokenRefs?.some((ref) => ref.field === 'gap')) {
      if (issue.kind === 'irregular-gap') {
        const gap = issue.common
        if (style.gap !== issue.gap || style.wrap || style.columns || style.justify === 'space-between' ||
          !(gap > 0 && gap <= 200 && Math.abs(gap - issue.gap) >= 4)) return
        return { summary: `间距：${style.gap} → ${gap} px`, style: { gap } }
      }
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
      // hug 会将最小高度强制置零，不生成无效补丁。
      if (style.heightMode === 'hug' || (style.minHeight ?? 0) >= 24) return
      next.minHeight = 24
      changes.push(`最小高度：${style.minHeight ?? 0} → 24 px`)
    }
  }
  if (changes.length) return { summary: changes.join('、'), style: next }
}

interface LayoutActions {
  change: Change | undefined
  link?: boolean
  removeStep?: number
  localOnly?: boolean
}

// 不以诊断文案授权删除。仅清理必然跳过的尾部、紧邻且无条件的同目标重复写入。
function redundantStep(node: DesignNode, issue: FlowFinding) {
  const steps = node.steps
  const index = issue.step - 1
  const step = steps?.[index]
  if (!steps || !step || index < 1 || !Number.isInteger(index) || step.action !== issue.action ||
    node.kind !== (issue.trigger === 'click' ? 'button' : 'form') || node.toggleTarget ||
    (node.href && node.href !== '#')) return false
  if (issue.kind === 'flow-after-jump')
    return steps.slice(0, index).some(item => item.action === 'navigate' && !item.condition && item.target.trim())
  const previous = steps[index - 1]
  return issue.kind === 'flow-repeat' && !step.condition && !previous.condition &&
    (step.action === 'show' || step.action === 'hide') &&
    previous.action === step.action && previous.target === step.target
}

export function layoutActions(layers: ReturnType<typeof indexLayers>, issue: LayoutIssue): LayoutActions | undefined {
  const layer = layers.get(issue.id)
  if (!layer || selectionIssue([layer.node], layers) || layer.node.textRuns?.length ||
    issue.kind === 'missing-image' || issue.kind === 'missing-source') return
  const node = layer.node
  const style = deviceStyle(node, issue.device)
  const bound = (field: keyof NodeStyle) => node.tokenRefs?.some((ref) => ref.field === field)
  if ('step' in issue) {
    if ((node.kind !== 'button' || style.buttonMode !== 'disabled') && redundantStep(node, issue))
      return { change: undefined, removeStep: issue.step, localOnly: true }
    return
  }
  if (issue.kind === 'oversized-image') return
  if (issue.kind === 'large-backdrop' || issue.kind === 'large-filter') {
    const field = issue.kind === 'large-backdrop' ? 'blur' : 'filterBlur'
    if (style[field] !== issue.radius || issue.radius < blurThreshold || bound(field) ||
      !(issue.width * issue.height >= blurArea)) return
    const name = field === 'blur' ? '背景模糊' : '图层模糊'
    return { localOnly: true, change: { summary: name + '：' + issue.radius + ' → 8 px', style: { [field]: 8 } } }
  }
  if (issue.kind === 'empty-link' || issue.kind === 'broken-link') {
    if (linkEditable(node) && style.buttonMode !== 'disabled') return { change: undefined, link: true, localOnly: true }
    return
  }
  const state = issue.kind === 'hover-contrast' || issue.kind === 'selected-contrast'
  const contrast = state || issue.kind === 'contrast'
  if (contrast && (style.overlayColor || style.gradientEnd)) return
  if (state && (node.kind !== 'button' || bound('color') || style.buttonMode === 'disabled' ||
    style.buttonMode === 'selected' || (issue.kind === 'hover-contrast'
      ? !style.hoverColor && !style.hoverBackground
      : style.buttonMode !== 'toggle' || (!style.selectedColor && !style.selectedBackground)))) return
  if (issue.kind === 'irregular-gap' && (node.kind !== 'section' || bound('gap'))) return
  // 常态修复不能绕开单项绑定，也不跨状态修改底色或覆盖独立四角。
  if (issue.kind === 'contrast' && (bound('color') || !['heading', 'text', 'button'].includes(node.kind) ||
    (node.kind === 'button' && (style.buttonMode === 'disabled' || style.buttonMode === 'selected' ||
      style.hoverBackground || style.selectedBackground)))) return
  const resizeText = issue.kind === 'hierarchy' || issue.kind === 'small-text' || issue.kind === 'tight-lines'
  if (resizeText && (node.kind !== (issue.kind === 'hierarchy' ? 'heading' : 'text') ||
    bound(issue.kind === 'tight-lines' ? 'lineHeight' : 'fontSize') || style.heightMode === 'fixed')) return
  const reflow = issue.kind === 'mobile-row' || issue.kind === 'tight-lines'
  if (reflow && (style.heightMode === 'fill' || style.position === 'sticky')) return
  if (issue.kind === 'consistency' && (node.kind !== 'button' || bound('radius') ||
    corners.some((corner) => bound(corner) || style[corner] != null))) return
  // 自带实色底的内层（含按钮默认底色）隔开了祖先的渐变。
  let inheritsPaper = contrast && !style.background && node.kind !== 'button'
  for (let parent = layer.parent; parent; parent = parent.parent) {
    const parentStyle = deviceStyle(parent.node, issue.device)
    if (reflow && (parentStyle.heightMode === 'fixed' || parentStyle.heightMode === 'fill' ||
      parentStyle.rotation || parentStyle.position === 'absolute' || parentStyle.freeLayout)) return
    if (inheritsPaper && parentStyle.overlayColor) return
    if (parentStyle.background) inheritsPaper = false
    if (resizeText && parentStyle.heightMode === 'fixed') return
    if (parentStyle.freeLayout) return state || issue.kind === 'irregular-gap' ? undefined : { change: undefined }
  }
  const change = changeFor(node, issue)
  if (state || reflow || issue.kind === 'irregular-gap') return change && { change, localOnly: true }
  return { change }
}

export function previewRepairs(
  doc: DesignDoc, page: DesignPage, issues: readonly LayoutIssue[], destinations?: ReadonlyMap<string, string>,
) {
  if (!issues.length || !doc.pages.includes(page)) return
  const device = issues[0].device
  const field = device === 'desktop' ? 'style' : device
  const layers = indexLayers(page.nodes)
  const edits = new Map<string, NodePatch>()
  const removed = new Map<string, Set<number>>()
  const pageIds = new Set(doc.pages.map((p) => p.id))
  const options = linkOptions(doc.pages, page.id)
  const rows: { issue: LayoutIssue; summary: string }[] = []
  for (const issue of issues) {
    if (issue.device !== device) return
    const actions = layoutActions(layers, issue)
    const patch = edits.get(issue.id) ?? {}
    if (actions?.removeStep && 'step' in issue) {
      const steps = removed.get(issue.id) ?? new Set<number>()
      if (steps.has(issue.step)) return
      steps.add(issue.step)
      removed.set(issue.id, steps)
      edits.set(issue.id, patch)
      rows.push({ issue, summary: `全端流程：原第 ${issue.step} 步「${actionNames[issue.action]}」→ 移除` })
      continue
    }
    if (actions?.link) {
      const target = options.find((item) => item.value === destinations?.get(issue.id))
      const node = layers.get(issue.id)!.node
      if (!target || patch.href || linkProblem(node, device, pageIds) !== issue.kind) return
      patch.href = '#' + target.value
      edits.set(issue.id, patch)
      const before = issue.kind === 'broken-link' ? '失效页面' : '未设置'
      rows.push({ issue, summary: `全端链接：${before} → ${target.label}` })
      continue
    }
    const change = actions?.change
    if (!change) return
    // 同层可同时修复多个属性；同一字段被重复提议时整批拒绝，不能依赖勾选顺序覆盖。
    const delta = patch[field] ?? {}
    if (Object.keys(change.style).some((key) => Object.hasOwn(delta, key))) return
    patch[field] = { ...delta, ...change.style }
    edits.set(issue.id, patch)
    rows.push({ issue, summary: change.summary })
  }
  // 引擎按端替换整个样式对象。每层仅生成一个补丁，保留本端覆盖且不固化继承值。
  const commands: Command[] = []
  for (const [id, patch] of edits) {
    const node = layers.get(id)!.node
    // 始终按原始序号过滤一次，预览反选或跨组勾选不会导致后续步骤错位。
    const steps = removed.get(id)
    if (steps) patch.steps = node.steps!.filter((_, i) => !steps.has(i + 1))
    if (patch[field]) patch[field] = { ...node[field], ...patch[field] }
    commands.push({ type: 'patch', id, patch })
  }
  const command: Command = rows.length === 1 ? commands[0] : { type: 'batch', commands }
  const draft = applyCommand(doc, page.id, command)
  if (draft !== doc) return { doc, page, rows, ids: [...edits.keys()], command, draft }
}

export function previewRepair(doc: DesignDoc, page: DesignPage, issue: LayoutIssue, destination?: string) {
  const proposal = previewRepairs(doc, page, [issue], destination ? new Map([[issue.id, destination]]) : undefined)
  if (proposal) return { ...proposal, ...proposal.rows[0] }
}
