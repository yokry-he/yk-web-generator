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
    if (!step || typeof step.target !== 'string' || !step.target.trim()) continue
    const { action, target, condition } = step
    if (condition !== undefined) {
      if (!condition || typeof condition.sectionId !== 'string') continue
      const section = runtime.section(condition.sectionId)
      if (!section || condition.state !== (section.visible ? 'visible' : 'hidden')) continue
    }
    if (action === 'navigate') {
      runtime.navigate(target)
      return
    }
    if (action === 'notice') {
      if (Array.from(target).length <= 120) runtime.notice(target)
      continue
    }
    const section = runtime.section(target)
    if (!section) continue
    switch (action) {
      case 'refresh':
        runtime.refresh?.(target)
        break
      case 'scroll':
        if (section.visible) runtime.scroll(target)
        break
      case 'show':
      case 'hide':
      case 'toggle': {
        const expanded = action === 'toggle' ? !section.expanded : action === 'show'
        if (expanded !== section.expanded) runtime.setExpanded(target, expanded)
        break
      }
    }
  }
}
