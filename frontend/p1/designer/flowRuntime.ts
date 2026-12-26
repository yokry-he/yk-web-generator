import type { FlowStep } from './model'

interface FlowRuntime {
  // expanded 是自身开关，visible 还考虑祖先容器；缺失目标与隐藏目标不同。
  section(id: string): { expanded: boolean; visible: boolean } | undefined
  setExpanded(id: string, expanded: boolean): void
  scroll(id: string): void
  refresh?(id: string): void
  navigate(pageId: string): void
  notice(text: string): void
}

// 同步更新显隐，下一步读到的是新状态，不依赖 Vue 刷新 DOM 的时机。
export function runFlow(steps: readonly FlowStep[], runtime: FlowRuntime) {
  if (!Array.isArray(steps) || steps.length > 8) return
  for (const step of steps) {
    if (runFlowStep(step, runtime) === 'navigate') return
  }
}

// 试演和实际执行只在注入的副作用上不同。区分条件不满足、目标不可见和幂等写入。
export function runFlowStep(step: FlowStep, runtime: FlowRuntime) {
  if (!step || typeof step.target !== 'string' || !step.target.trim()) return 'invalid'
  const { action, target, condition } = step
  if (condition !== undefined) {
    if (!condition || typeof condition.sectionId !== 'string') return 'invalid'
    const section = runtime.section(condition.sectionId)
    if (!section) return 'invalid'
    if (condition.state !== (section.visible ? 'visible' : 'hidden')) return 'unmatched'
  }
  if (action === 'navigate') {
    runtime.navigate(target)
    return 'navigate'
  }
  if (action === 'notice') {
    if (Array.from(target).length > 120) return 'invalid'
    runtime.notice(target)
    return 'executed'
  }
  const section = runtime.section(target)
  if (!section) return 'invalid'
  switch (action) {
    case 'refresh':
      runtime.refresh?.(target)
      return 'executed'
    case 'scroll':
      if (!section.visible) return 'invisible'
      runtime.scroll(target)
      return 'executed'
    case 'show':
    case 'hide':
    case 'toggle': {
      const expanded = action === 'toggle' ? !section.expanded : action === 'show'
      if (expanded === section.expanded) return 'unchanged'
      runtime.setExpanded(target, expanded)
      return 'executed'
    }
    default:
      return 'invalid'
  }
}
