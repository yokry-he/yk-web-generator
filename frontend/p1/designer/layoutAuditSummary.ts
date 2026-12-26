import { issueTitles, suggestions, type LayoutIssue } from './layoutAudit'
import { contrastLabel, contrastRatio } from './layoutAuditDesign'
import { qualityEvidence } from './layoutAuditQuality'
import type { Device } from './model'

export const devices = { desktop: '桌面端', tablet: '平板端', mobile: '移动端' }

// 详情可能含重叠图层名、流程目标名等项目内容。只重建数值或枚举证据，不清洗、截取原句。
function evidence(issue: LayoutIssue) {
  if ('step' in issue || 'width' in issue) return qualityEvidence(issue)
  switch (issue.kind) {
    case 'contrast':
    case 'hover-contrast':
    case 'selected-contrast':
      return '对比度 ' + contrastLabel(contrastRatio(issue.ink, issue.paper)) + '，目标 ' + issue.minimum + ':1'
    case 'small-target':
      return issue.size ? issue.size.width + ' × ' + issue.size.height + ' px' : ''
    case 'small-text': return issue.fontSize + ' px'
    case 'tight-lines': return '行高 ' + issue.lineHeight + ' 倍'
    case 'mobile-row': return '横向溢出 ' + issue.rowOverflow + ' px'
    case 'hierarchy': return '标题 ' + issue.heading + ' px，正文 ' + issue.body + ' px'
    case 'irregular-gap': return issue.gap + ' px，同组 ' + issue.common + ' px'
    case 'consistency': return issue.radius + ' px，同组 ' + issue.common + ' px'
    default: return ''
  }
}

export function auditReferences(issues: readonly LayoutIssue[]) {
  const refs = new Map<string, string>()
  for (const { id } of issues) {
    if (!refs.has(id)) refs.set(id, 'L' + (refs.size + 1))
  }
  return refs
}

// 摘要与本地选项共享同一批示例。编号属于图层，不能据此扩大到该层被省略的其他问题。
export function auditGroups(issues: readonly LayoutIssue[]) {
  const groups = new Map<LayoutIssue['kind'], { count: number; examples: LayoutIssue[] }>()
  for (const issue of issues) {
    const group = groups.get(issue.kind) ?? { count: 0, examples: [] as LayoutIssue[] }
    group.count++
    if (group.examples.length < 3) group.examples.push(issue)
    groups.set(issue.kind, group)
  }
  return groups
}

export function auditSummary(
  issues: readonly LayoutIssue[], device: Device, width: number, refs = auditReferences(issues),
) {
  if (!issues.length) return ''
  const lines = [
    `页面质量审阅｜${devices[device]} · ${Math.round(width)} px · ${issues.length} 项提示`,
    '请按用户影响排序，列出修复建议和验证步骤。L 编号仅代表本次检查的图层，性能提示不是耗时实测。',
  ]
  for (const [kind, { count, examples }] of auditGroups(issues)) {
    const rest = count > examples.length ? '，另有 ' + (count - examples.length) + ' 项' : ''
    const labels = examples.map(issue => {
      const detail = evidence(issue)
      return refs.get(issue.id)! + (detail ? '（' + detail + '）' : '')
    })
    lines.push(`${issueTitles[kind]} × ${count}：${labels.join('、')}${rest}。\n建议：${suggestions[kind]}`)
  }
  return lines.join('\n\n')
}
