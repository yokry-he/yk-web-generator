import { deviceStyle, labels } from './canvasStyle'
import { backdrop, designGroup, type DesignFinding } from './layoutAuditDesign'
import { overlaps, type LayerBox } from './layoutAuditGeometry'
import { linkProblem, type LinkFinding } from './layoutAuditLinks'
import { flowInspector, performanceFindings, qualityAdvice, qualityEvidence, qualityTitles, type QualityFinding } from './layoutAuditQuality'
import type { DesignDoc, DesignNode, DesignPage, Device } from './model'

export interface LayoutAuditInput {
  page: DesignPage
  doc?: DesignDoc
  device: Device
  viewport?: HTMLElement
  zoom: number
}

const layoutTitles = {
  bounds: '图层越界',
  clipped: '文字截断',
  overflow: '文字溢出',
  overlap: '疑似重叠',
  gap: '间距过大',
  padding: '内边距过大',
  'small-target': '点击区域过小',
  'mobile-row': '移动端横排溢出',
  'missing-image': '图片缺失',
  'missing-source': '组件源缺失',
}

export const issueTitles = {
  ...layoutTitles,
  ...qualityTitles,
  contrast: '文字对比度不足',
  'small-text': '正文字号偏小',
  'tight-lines': '正文行距过紧',
  hierarchy: '字号层级不清',
  consistency: '按钮圆角不一致',
  'irregular-gap': '同组间距不一致',
  'hover-contrast': '悬停对比度不足',
  'selected-contrast': '选中对比度不足',
  'empty-link': '按钮链接为空',
  'broken-link': '站内链接失效',
}

// 建议可作为局部重设计的初始指令，不带图层名、原文或关联对象。
export const suggestions: Record<keyof typeof issueTitles, string> = {
  ...qualityAdvice,
  bounds: '收窄图层或调整偏移，让内容留在父级范围内。',
  clipped: '放开固定高度，或调小字号和行高，让文字完整显示。',
  overflow: '为文字留出换行空间，检查字号与容器尺寸。',
  overlap: '调整定位或拉开间距，避免遮挡相邻内容。',
  gap: '减少留白，适当缩小同级内容的间距。',
  padding: '减小左右内边距，为内容留出更多宽度。',
  'small-target': '增大按钮内边距，或放宽固定宽高限制。',
  'mobile-row': '允许横排内容在移动端换行，核对顺序与行间距。',
  'missing-image': '在素材库中重新选择可用的图片。',
  'missing-source': '检查组件来源，重新插入有效实例。',
  contrast: '仅调整文字颜色，增强与底色的对比度，保留背景和字号。',
  'small-text': '将正文字号增大到 12 px，保留配色并检查窄屏换行。',
  'tight-lines': '将多行正文行高调至 1.5 倍，检查段落间距与下方内容。',
  hierarchy: '适当增大标题字号，与相邻正文拉开层级，保留配色。',
  consistency: '如按钮用途相同，将圆角与同组按钮统一，保留配色与尺寸。',
  'irregular-gap': '若区块用途相同，可沿用同组其余区块的间距。',
  'hover-contrast': '调整悬停文字色，保留默认配色和悬停底色。',
  'selected-contrast': '调整选中文字色，保留默认配色和选中底色。',
  'empty-link': '选择站内页面，或在图层属性中设置链接或点击动作。',
  'broken-link': '重新选择现有页面，或在图层属性中更换链接。',
}

export function repairInstruction(kind: LayoutIssue['kind']) {
  const advice = kind in layoutTitles ? '仅在允许范围内调整字号、行高和间距，保持内容与配色。' : suggestions[kind]
  return '修复当前断点的' + issueTitles[kind] + '。' + advice
}

export type LayoutIssue = Target & ({ kind: keyof typeof layoutTitles } | DesignFinding | LinkFinding | QualityFinding) & {
  detail: string
  device: Device
  suggestion: string
  size?: { width: number; height: number }
  verticalOverflow?: boolean
  rowOverflow?: number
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

function textIssue(el: HTMLElement, css: CSSStyleDeclaration, copy: HTMLElement, text: CSSStyleDeclaration) {
  // client/scroll 已是逻辑像素。只测文案和明确裁剪它的图层，避开编辑标记与嵌入区的滚动条。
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
export function auditLayout({ viewport, page, device, zoom, doc }: LayoutAuditInput) {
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
  const design: LayoutIssue[] = []
  const links: LayoutIssue[] = []
  const performance: LayoutIssue[] = []
  const flows: LayoutIssue[] = []
  const pages = doc && new Set(doc.pages.map((item) => item.id))
  const inspectFlow = flowInspector(page.nodes, device, pages)
  let flowsChecked = 0
  const gapLimit = { mobile: 48, tablet: 64, desktop: 96 }[device]
  let contrastChecked = 0
  function reportDesign(target: Target, finding: DesignFinding, detail: string) {
    design.push({ ...target, ...finding, detail, device, suggestion: suggestions[finding.kind] })
  }
  function report(
    { id, label }: Target, kind: keyof typeof layoutTitles, detail: string,
    evidence?: Pick<LayoutIssue, 'size' | 'verticalOverflow' | 'rowOverflow'>,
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
    if (gap > gapLimit)
      report(target, 'gap', '同级内容间距 ' + Math.round(gap) + ' px')
    else if ((flow === 'row' || flow === 'column') && gap > 0) return gap
  }

  function visit(
    parent: HTMLElement, bounds: Box, paper: string | null | undefined, nodes?: DesignNode[], instance?: Target,
  ) {
    const local = new Map(nodes?.map((node) => [node.id, node]))
    const siblings: Layer[] = []
    const group = designGroup(parent, reportDesign, device)
    // 同级绝对定位层可能充当背景图，透明文字不能直接假定看见的是父级底色。
    const stacked = nodes?.some((item) => !item.hidden && deviceStyle(item, device).position === 'absolute')
    const inherited = stacked && paper ? undefined : paper
    let flowCount = 0
    const mobileRow = device === 'mobile' && parent.dataset.flow === 'row'
    let widest = 0
    let occupied = 0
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
      // 顶层渐变可能尚未反映到计算样式；透明后代不能沿用渐变下的实色。
      const base = node && (section || copy) ? backdrop(css, inherited) : null
      const layerPaper = base !== null && node && deviceStyle(node, device).overlayColor ? undefined : base
      const name = short(
        node?.name || node?.customText || copy?.textContent || node?.text || el.dataset.label || '',
      )
      const target = instance
        ? { id: instance.id, label: instance.label + ' / ' + name }
        : { id: node!.id, label: name || labels[node!.kind] }
      if (box.width > 0 && box.height > 0) {
        if (!instance) checked++
        if (node) {
          for (const finding of performanceFindings(node, device, el, box)) {
            performance.push({ ...target, ...finding, device, detail: qualityEvidence(finding), suggestion: suggestions[finding.kind] })
          }
          const findings = inspectFlow(node)
          if (findings) {
            flowsChecked++
            for (const finding of findings)
              flows.push({ ...target, ...finding, device, suggestion: suggestions[finding.kind] })
          }
        }
        if (css.position !== 'absolute') {
          flowCount++
          if (mobileRow) {
            const width = box.width + (parseFloat(css.marginLeft) || 0) + (parseFloat(css.marginRight) || 0)
            widest = Math.max(widest, width)
            occupied += width
          }
        }
        const outside = boundary(box, bounds)
        if (outside) report(target, 'bounds', '超出' + (parent === surface ? '画布' : '父容器') + outside)
        if (!el.classList.contains('yk-canvas-divider')) {
          siblings.push({ ...target, ...box, absolute: css.position === 'absolute' })
        }
        if (copy?.textContent) {
          const text = getComputedStyle(copy)
          const issue = textIssue(el, css, copy, text)
          if (issue) report(target, issue, issue === 'clipped' ? '部分文字被裁剪' : '文字超出排版区域', {
            verticalOverflow: el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1,
          })
          if (node && !outside && !issue && copy.textContent.trim())
            group.sample(target, node, el, css, text, layerPaper, flowCount, copy)
        }
        if (el.classList.contains('yk-canvas-button')) {
          const disabled = node && deviceStyle(node, device).buttonMode === 'disabled'
          const kind = node && linkProblem(node, device, pages)
          if (kind) links.push({
            ...target, kind, device, suggestion: suggestions[kind],
            detail: kind === 'empty-link' ? '未设置点击动作' : '目标页面已不存在',
          })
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
        const row = visit(el, box, layerPaper, node?.children, instance)
        const count = row.flowCount
        // 以当前渲染的排列为准，已按容器宽度转成纵排的断点不再建议换行。
        if (device === 'mobile' && node && count >= 2 && count === node.children.length &&
          el.dataset.flow === 'row' && css.flexWrap === 'nowrap' && el.clientWidth > 0) {
          const inner = el.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0)
          const rowOverflow = Math.round(row.occupied + (count - 1) * (parseFloat(css.columnGap) || 0) - inner)
          if (rowOverflow > 1 && row.widest <= inner + 1 && el.scrollWidth > el.clientWidth + 1)
            report(target, 'mobile-row', `横排内容超出容器 ${rowOverflow} px`, { rowOverflow })
        }
        const gap = spacing(target, el, css, box.width, count)
        if (node && gap && count === node.children.length && box.height > 0)
          group.section(target, node, css, gap)
      }
      if (linked) {
        const inner = el.querySelector<HTMLElement>('.yk-instance-surface')
        if (inner) visit(inner, box, null, undefined, instance ?? target)
        else if (el.querySelector('.yk-canvas-missing')) report(target, 'missing-source', '找不到关联的源组件')
      }
    }
    for (const [item, other] of overlaps(siblings)) {
      report(item, 'overlap', '与「' + other.label + '」大面积重叠')
    }
    contrastChecked += group.finish()
    return { flowCount, widest, occupied }
  }
  const sheet = surface.closest('.design-sheet')
  const paper = sheet ? backdrop(getComputedStyle(sheet), undefined) : undefined
  visit(surface, canvas, backdrop(getComputedStyle(surface), paper), page.nodes)
  const all = issues.concat(design, links, performance, flows)
  const accessibility = all.filter(item => ['contrast', 'hover-contrast', 'selected-contrast',
    'small-text', 'tight-lines', 'small-target', 'clipped', 'overflow'].includes(item.kind))
  return {
    issues: all, layout: issues, design, links, performance, flows, accessibility,
    flowsChecked, contrastChecked, checked, width: canvas.width,
  }
}
