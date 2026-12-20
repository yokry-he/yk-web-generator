import type { Project } from './studio'

type TextField = 'goal' | 'rules'
type ListField = 'pages' | 'roles' | 'data'
type Blueprint = Pick<Project, TextField | ListField>
type Change =
  | { field: TextField; before: string; after: string }
  | {
      field: ListField
      added: string[]
      removed: string[]
      order?: { before: string[]; after: string[] }
    }

// 与 PlanFields 的标签提交语义一致，保留首个出现的位置。
function tags(values: string[]) {
  return new Set(values.map((value) => value.trim()).filter(Boolean))
}

function compareList(field: ListField, before: Set<string>, after: Set<string>): Change | null {
  const removed = [...before].filter((item) => !after.has(item))
  const added = [...after].filter((item) => !before.has(item))
  if (field === 'pages') {
    // 只比较两版都存在的页面。新增、删除引起的下标偏移不属于调序。
    const previous = [...before].filter((page) => after.has(page))
    const current = [...after].filter((page) => before.has(page))
    if (previous.some((page, index) => page !== current[index])) {
      return { field, added, removed, order: { before: [...before], after: [...after] } }
    }
  }
  return added.length || removed.length ? { field, added, removed } : null
}

function suggest(change: Change): string[] {
  if ('before' in change) {
    if (change.field === 'goal') {
      const goalCheck = change.after
        ? '按新目标走一遍主要流程，核对最终结果是否符合预期。'
        : '重新确认主要任务和验收标准，检查保留的流程是否仍有必要。'
      return [goalCheck]
    }
    if (!change.after) return ['重试原规则涉及的操作，确认哪些限制和提示仍应保留。']
    const checks = ['分别尝试符合和不符合规则的输入，核对处理结果与提示。']
    if (change.before) checks.push('对照新旧规则，检查边界条件下的预期结果是否变化。')
    return checks
  }

  const checks: string[] = []
  if (change.field === 'pages') {
    if (change.added.length) checks.push('从预定入口打开新增页面，检查内容和返回路径。')
    if (change.removed.length) checks.push('核对导航和旧链接，检查已移除页面的入口如何处理。')
    if (change.order) checks.push('核对页面顺序，确认首个页面和导航次序符合预期。')
  } else if (change.field === 'roles') {
    if (change.added.length) checks.push('以新增角色访问允许和受限的功能，核对可见内容与操作权限。')
    if (change.removed.length) checks.push('检查原角色成员的访问范围，确认权限调整符合预期。')
  } else {
    if (change.added.length) checks.push('分别使用空数据和示例记录，核对新增数据对象的展示与处理。')
    if (change.removed.length) checks.push('检查保留的页面和业务规则是否仍引用已移除的数据对象。')
  }
  return checks
}

export function blueprintDiff(before: Blueprint, after: Blueprint) {
  const changes: Change[] = []
  const currentPages = tags(after.pages)
  const compareText = (field: TextField) => {
    const previous = before[field].trim()
    const current = after[field].trim()
    if (previous !== current) changes.push({ field, before: previous, after: current })
  }

  compareText('goal')
  for (const field of ['pages', 'roles', 'data'] as const) {
    const current = field === 'pages' ? currentPages : tags(after[field])
    const change = compareList(field, tags(before[field]), current)
    if (change) changes.push(change)
  }
  compareText('rules')
  if (!changes.length) return null

  // 蓝图未记录页面与规则、角色或数据的绑定，不按名称猜测依赖关系。
  const first = changes[0]
  const additionsOnly = changes.length === 1 && first.field === 'pages' && !first.removed.length && !first.order
  return {
    changes,
    reviewPages: additionsOnly ? first.added : [...currentPages],
    scenarios: changes.flatMap(suggest),
  }
}
