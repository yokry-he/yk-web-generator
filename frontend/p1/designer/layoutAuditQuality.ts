import { deviceStyle } from './canvasStyle'
import { diagnoseFlow, flowSections } from './flowDiagnostics'
import { interactions } from './interaction'
import type { DesignNode, Device, FlowStep } from './model'

export const qualityTitles = {
  'large-backdrop': '大面积背景模糊',
  'large-filter': '大面积图层模糊',
  'oversized-image': '图片分辨率偏高',
  'flow-target': '流程目标缺失',
  'flow-repeat': '重复设置显隐',
  'flow-after-jump': '跳转后仍有步骤',
  'flow-condition': '流程条件不成立',
  'flow-scroll': '滚动可能无效',
  'flow-refresh': '没有可刷新的数据',
}

export const qualityAdvice: Record<keyof typeof qualityTitles, string> = {
  'large-backdrop': '降低背景模糊半径，复核文字对比度和滚动流畅度。',
  'large-filter': '降低图层模糊半径，核对边缘和遮挡效果。',
  'oversized-image': '按最大展示尺寸和高清屏需求导出较小的副本，保留原图。',
  'flow-target': '重新选择有效的页面或容器，再试演流程。',
  'flow-repeat': '核对显隐顺序，移除不改变状态的重复步骤。',
  'flow-after-jump': '必要动作应移到跳转前，确认无用后再移除。',
  'flow-condition': '检查前序显隐动作与当前条件是否相互矛盾。',
  'flow-scroll': '先展开目标及其上级，检查后续滚动、隐藏与跳转动作。',
  'flow-refresh': '检查刷新目标，确认容器内有绑定公开数据的图表或表格。',
}

type Dimensions = { width: number; height: number }
type PerformanceFinding = Dimensions & (
  | { kind: 'large-backdrop' | 'large-filter'; radius: number }
  | { kind: 'oversized-image'; naturalWidth: number; naturalHeight: number }
)
export type FlowFinding = {
  kind: Extract<keyof typeof qualityTitles, `flow-${string}`>
  step: number
  action: FlowStep['action']
  trigger: 'click' | 'success'
}
export type QualityFinding = PerformanceFinding | FlowFinding

// 这些是本地筛查阈值，不是耗时测量。沿用已换算为逻辑像素的图层矩形，不触发二次布局或图片请求。
export const blurThreshold = 16
export const blurArea = 60_000
export function performanceFindings(node: DesignNode, device: Device, el: HTMLElement, box: Dimensions) {
  const style = deviceStyle(node, device)
  const findings: PerformanceFinding[] = []
  const size = { width: Math.round(box.width), height: Math.round(box.height) }
  if (size.width * size.height >= blurArea) {
    if (style.blur && style.blur >= blurThreshold)
      findings.push({ kind: 'large-backdrop', ...size, radius: style.blur })
    if (style.filterBlur && style.filterBlur >= blurThreshold)
      findings.push({ kind: 'large-filter', ...size, radius: style.filterBlur })
  }
  if (node.kind === 'image') {
    const image = el.querySelector<HTMLImageElement>('.yk-canvas-photo')
    if (image?.complete) {
      const { naturalWidth, naturalHeight } = image
      // 两轴都超过三倍才提示，避免把裁切或主动放大需要的像素当成浪费。
      const factor = 3 * (style.imageZoom ?? 100) / 100
      if (naturalWidth * naturalHeight >= 4_000_000 &&
        naturalWidth > box.width * factor && naturalHeight > box.height * factor)
        findings.push({ kind: 'oversized-image', ...size, naturalWidth, naturalHeight })
    }
  }
  return findings
}

const diagnostics: Readonly<Partial<Record<string, FlowFinding['kind']>>> = {
  '跳转后不执行': 'flow-after-jump',
  '条件不成立': 'flow-condition',
  '重复显示': 'flow-repeat',
  '重复隐藏': 'flow-repeat',
  '目标不可见': 'flow-scroll',
  '初始隐藏': 'flow-scroll',
  '滚动被替代': 'flow-scroll',
  '滚动取消': 'flow-scroll',
  '没有可刷新的数据': 'flow-refresh',
}

export function flowInspector(nodes: DesignNode[], device: Device, pages?: ReadonlySet<string>) {
  let sections: ReturnType<typeof flowSections> | undefined
  return (node: DesignNode) => {
    if (node.kind !== 'button' && node.kind !== 'form') return
    const style = deviceStyle(node, device)
    if (node.kind === 'button' && style.buttonMode === 'disabled') return
    const flow = interactions(node, style).find(item => item.action === 'flow')
    if (!flow) return
    const scope = sections ??= flowSections(nodes)
    const problems = diagnoseFlow(flow.steps, scope)
    const findings: (FlowFinding & { detail: string })[] = []
    flow.steps.forEach(({ action, condition, target }, index) => {
      const missing = (condition && !scope.has(condition.sectionId)) ||
        (action === 'navigate' ? pages && !pages.has(target) : action !== 'notice' && !scope.has(target))
      const problem = problems[index]
      const kind = missing ? 'flow-target' : problem && diagnostics[problem.title]
      if (!kind) return
      const finding = { kind, step: index + 1, trigger: flow.trigger, action }
      const reason = missing ? '目标或条件引用已失效。' : problem!.reason
      findings.push({ ...finding, detail: qualityEvidence(finding) + '：' + reason })
    })
    return findings
  }
}

export const actionNames: Record<FlowStep['action'], string> = {
  show: '显示', hide: '隐藏', toggle: '切换', scroll: '滚动', navigate: '跳转', notice: '提示', refresh: '刷新',
}

// 本地详情可能含目标名；交接摘要只能使用这里的结构化证据。
export function qualityEvidence(item: QualityFinding) {
  if ('step' in item)
    return (item.trigger === 'click' ? '按钮点击' : '表单成功') + ' · 第 ' + item.step + ' 步' + actionNames[item.action]
  const size = item.width + ' × ' + item.height + ' px'
  return item.kind === 'oversized-image'
    ? '原图 ' + item.naturalWidth + ' × ' + item.naturalHeight + ' px，展示 ' + size
    : '范围 ' + size + '，模糊半径 ' + item.radius + ' px'
}
