import type { LayoutIssue } from './layoutAudit'
import { auditGroups } from './layoutAuditSummary'

export interface AdviceTarget {
  id: string
  label: string
  fixes: LayoutIssue[]
}

// 本地映射只接受当前审阅的检查对象。链接选址、流程删步都需要人工决定。
export function adviceTargets(issues: readonly LayoutIssue[], refs: ReadonlyMap<string, string>,
  styles: ReadonlySet<LayoutIssue>) {
  const targets = new Map<string, AdviceTarget>()
  for (const { examples } of auditGroups(issues).values()) {
    for (const issue of examples) {
      const key = refs.get(issue.id)
      if (!key) continue
      const target: AdviceTarget = targets.get(key) ?? { id: issue.id, label: issue.label, fixes: [] }
      if (styles.has(issue) && !('step' in issue) && issue.kind !== 'empty-link' && issue.kind !== 'broken-link')
        target.fixes.push(issue)
      targets.set(key, target)
    }
  }
  return targets
}

// 审阅结果没有命令语义，只能定位到这次脱敏摘要实际列出的示例。
export function adviceRequest(summary: string) {
  const keys = [...new Set(summary.match(/\bL\d+\b/g))]
  const constraint = {
    type: 'object', required: ['reviews'], additionalProperties: false,
    properties: {
      reviews: {
        type: 'array', minItems: 1, maxItems: Math.min(keys.length, 8),
        items: {
          type: 'object', additionalProperties: false, required: ['key', 'advice'],
          properties: {
            key: { type: 'string', enum: keys },
            advice: { type: 'string', minLength: 1, maxLength: 180 },
          },
        },
      },
    },
  }
  const prompt = [
    '请审阅页面质量。只返回 JSON，格式为 {"reviews":[{"key":"' + keys[0] + '","advice":"优先原因、修复建议和验证方式"}]}。',
    '按影响从大到小列出 1 至 8 个摘要中出现的图层编号，每个编号仅一次。优先关注无障碍和窄屏可用性。建议使用 1 至 180 字的中文纯文本，不含链接、代码或标记，不声称已执行修改。',
    summary,
  ].join('\n')
  return { keys, prompt, constraint }
}

export type Advice = { key: string; advice: string }
export function readAdvice(raw: string, keys: readonly string[]): Advice[] {
  const error = new Error('请核对审阅 JSON、图层编号和建议内容，最多 8 项且编号不可重复。')
  if (raw.length > 48000) throw error
  let result
  try {
    result = JSON.parse(raw)
  } catch {
    throw error
  }
  const rows = result?.reviews
  if (!Array.isArray(rows) || Object.keys(result).length !== 1 || !rows.length || rows.length > 8) throw error
  const allowed = new Set(keys)
  return rows.map(row => {
    if (!row || Object.keys(row).length !== 2 || !allowed.delete(row.key) ||
      typeof row.advice !== 'string' || !row.advice.trim() || Array.from(row.advice).length > 180 ||
      /[<>\x00-\x1f\x60]|:\/\/|www\./i.test(row.advice)) throw error
    return { key: row.key, advice: row.advice.trim() }
  })
}
