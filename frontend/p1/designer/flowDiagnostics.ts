import type { DesignNode, FlowStep } from './model'

interface Section {
  id: string
  label: string
  hidden: boolean
  hasFeed?: boolean
  parent?: Section
}

export interface FlowDiagnostic {
  title: string
  reason: string
}

// 与 CanvasSurface 一样只沿真实容器下钻，不跨入实例自己的画布。
export function flowSections(nodes: readonly DesignNode[]) {
  const sections = new Map<string, Section>()
  function visit(items: readonly DesignNode[], parent?: Section) {
    for (const node of items) {
      if (node.widget?.dataset?.feed || node.kind === 'instance') {
        for (let current = parent; current; current = current.parent) current.hasFeed = true
      }
      if (node.kind !== 'section') continue
      const label = node.name?.trim() || node.text.trim() || '容器'
      const section = { id: node.id, label, hidden: !!node.hidden, parent }
      sections.set(node.id, section)
      visit(node.children, section)
    }
  }
  visit(nodes)
  return sections
}

function path(section?: Section) {
  const result: Section[] = []
  for (let item = section; item; item = item.parent) result.push(item)
  return result
}

// 仅推导所有到达本步的路径都成立的事实。初始值可能被此前的点击改变，
// 不参与必然性判断；条件写入不确定时仍保留写入记录，避免再用初始值提示。
export function diagnoseFlow(
  steps: readonly FlowStep[],
  sections: ReadonlyMap<string, Section>,
  completeCount = steps.length,
) {
  const issues: (FlowDiagnostic | undefined)[] = Array(steps.length).fill(undefined)
  const writes = new Map<Section, { expanded: boolean | undefined; step: number }>()
  const closed = (chain: Section[]) => chain.find(item => writes.get(item)?.expanded === false)
  const opened = (chain: Section[]) => chain.every(item => writes.get(item)?.expanded === true)
  const cause = (item: Section) => '第 ' + writes.get(item)!.step + ' 步已隐藏「' + item.label + '」'
  let jump = 0
  let pending: { index: number; chain: Section[] } | undefined

  for (const [i, row] of steps.entries()) {
    if (jump) {
      issues[i] = { title: '跳转后不执行', reason: '第 ' + jump + ' 步跳转后流程结束，本步不会执行。' }
      continue
    }
    // 遇到未确定的动作后，既不能推断后续状态，也不能提前结算待滚动。
    if (i >= completeCount) return issues
    const { action, condition } = row
    const guard = condition && sections.get(condition.sectionId)
    if (condition && !guard) continue
    const guards = path(guard)
    const blocker = closed(guards)
    const visible = condition?.state === 'visible'
    if (guard && (visible ? blocker : opened(guards))) {
      issues[i] = {
        title: '条件不成立',
        reason: blocker
          ? cause(blocker) + '，无法满足可见条件。'
          : '「' + guard.label + '」已可见，无法满足隐藏条件。',
      }
      continue
    }
    const certain = !guard || (visible ? opened(guards) : !!blocker)
    if (action === 'notice') continue
    if (action === 'navigate') {
      if (!row.target.trim()) continue
      if (certain) {
        jump = i + 1
        if (pending) issues[pending.index] = { title: '滚动取消', reason: '第 ' + jump + ' 步跳转会取消待执行的滚动。' }
      }
      pending = undefined
      continue
    }
    const target = sections.get(row.target)
    if (action === 'refresh') {
      if (target && !target.hasFeed)
        issues[i] = { title: '没有可刷新的数据', reason: '请在目标容器中为图表或表格绑定公开数据源。' }
      continue
    }
    if (!target) continue
    const chain = path(target)
    if (action === 'scroll') {
      const hidden = closed(chain)
      if (hidden || (guard && !visible && chain.includes(guard))) {
        issues[i] = {
          title: '目标不可见',
          reason: hidden ? cause(hidden) + '，本步会跳过滚动。' : '条件要求目标或其上级隐藏，滚动却需要目标可见。',
        }
        continue
      }
      const initial = chain.find(item => item.hidden && !writes.has(item) && !(visible && guards.includes(item)))
      if (initial) {
        issues[i] = { title: '初始隐藏', reason: '「' + initial.label + '」初始隐藏，若仍未展开就会跳过滚动。' }
      }
      // 画布只保留最后一次有效滚动；后一步不确定时，不断言前一步被替代。
      if (pending && certain && opened(chain)) {
        issues[pending.index] = { title: '滚动被替代', reason: '第 ' + (i + 1) + ' 步的滚动会取代本步。' }
      }
      pending = { index: i, chain }
      continue
    }

    const before = writes.get(target)
    const expanded = action === 'toggle'
      ? (before?.expanded === undefined ? undefined : !before.expanded)
      : action === 'show'
    // 隐藏条件可能只是上级收起；只有排除这种情况，才能推断自身开关。
    const implied = visible ? guards.includes(target) : guard === target && opened(chain.slice(1))
    const same = before && before.expanded === expanded
    if (action !== 'toggle' && (same || (implied && visible === expanded))) {
      const state = expanded ? '显示' : '隐藏'
      issues[i] = {
        title: '重复' + state,
        reason: same
          ? '第 ' + before.step + ' 步已将此容器设为' + state + '，无需重复设置。'
          : '满足条件时，容器自身已处于' + state + '状态。',
      }
      continue
    }
    writes.set(target, { expanded: certain ? expanded : undefined, step: i + 1 })
  }
  if (pending) {
    const hidden = closed(pending.chain)
    if (hidden) issues[pending.index] = { title: '滚动取消', reason: cause(hidden) + '，流程结束时目标不可见。' }
  }
  return issues
}
