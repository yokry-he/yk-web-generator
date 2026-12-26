import type { flowSections } from './flowDiagnostics'
import { runFlowStep } from './flowRuntime'
import type { FlowStep, Variable } from './model'
import { resolveText } from './variables'

type Sections = ReturnType<typeof flowSections>
type Result = ReturnType<typeof runFlowStep> | 'unreachable'
interface Frame {
  result: Result
  guard?: string
  detail: string
}

export function trialSections(steps: readonly FlowStep[], sections: Sections) {
  const ids = new Set<string>()
  function include(id: string) {
    for (let item = sections.get(id); item; item = item.parent) ids.add(item.id)
  }
  for (const step of steps) {
    if (step.condition) include(step.condition.sectionId)
    if (step.action !== 'notice' && step.action !== 'navigate') include(step.target)
  }
  return Array.from(ids)
}

// 最多八步，每次从同一份初始开关重放前缀，不缓存或修改画布状态。
export function trialFlow(
  steps: readonly FlowStep[],
  sections: Sections,
  count: number,
  initial: ReadonlyMap<string, boolean> = new Map(),
  variables?: Variable[],
) {
  const expanded = new Map(initial)
  const frames: Frame[] = []
  const refreshes = new Map<string, Frame>()
  let scroll: { frame: Frame; id: string } | undefined
  let jumped = false
  function section(id: string) {
    const item = sections.get(id)
    if (!item) return
    const open = expanded.get(id) ?? !item.hidden
    let visible = open
    for (let p = item.parent; p && visible; p = p.parent) visible = expanded.get(p.id) ?? !p.hidden
    return { expanded: open, visible }
  }
  function state(id: string) {
    const value = section(id)
    if (!value) return '不可用'
    return value.visible ? '可见' : value.expanded ? '上级隐藏' : '隐藏'
  }
  const ids = trialSections(steps, sections)
  const snapshot = () => ids.map(id => ({ id, state: state(id), expanded: !!section(id)?.expanded }))
  const before = snapshot()
  if (steps.length <= 8) {
    for (const step of steps.slice(0, count)) {
      const { action, condition, target } = step
      const guard = condition ? state(condition.sectionId) : undefined
      const prior = state(target)
      let detail = ''
      const result = runFlowStep(step, {
        section,
        setExpanded(id, open) {
          expanded.set(id, open)
          detail = prior + ' → ' + state(id)
        },
        notice(text) {
          detail = '提示：' + Array.from(resolveText(text, variables)).slice(0, 120).join('')
        },
        refresh() { detail = '模拟刷新 · 待结算' },
        scroll() { detail = '待滚动' },
        navigate() { detail = '模拟跳转 · 流程结束' },
      })
      if (result === 'invalid') detail = '目标或条件不可用'
      if (result === 'unmatched') detail = '条件不满足'
      if (result === 'invisible') detail = '目标不可见'
      if (result === 'unchanged') detail = prior + ' · 开关未变化'
      const frame: Frame = { result, guard, detail }
      frames.push(frame)
      if (result === 'navigate') {
        jumped = true
        break
      }
      if (result !== 'executed') continue
      if (action === 'scroll') {
        if (scroll) scroll.frame.detail = '被后续滚动替代'
        scroll = { frame, id: target }
      }
      if (action === 'refresh') {
        if (!sections.get(target)?.hasFeed) frame.detail = '模拟刷新 · 未绑定数据源'
        else if (refreshes.has(target)) frame.detail = '模拟刷新 · 同目标合并'
        else refreshes.set(target, frame)
      }
    }
  }
  const cursor = frames.length
  const done = jumped || cursor === steps.length
  // 与 CanvasSurface 一致，跳转丢弃旧页待执行效果；试演不访问接口。
  if (done) {
    if (scroll) scroll.frame.detail = jumped ? '跳转取消滚动'
      : section(scroll.id)?.visible ? '模拟滚动' : '结束时隐藏 · 取消滚动'
    for (const frame of refreshes.values()) frame.detail = jumped ? '跳转取消刷新' : '模拟刷新 · 不发送请求'
    while (frames.length < steps.length) frames.push({ result: 'unreachable', detail: '跳转后不执行' })
  }
  return { frames, cursor, done, before, after: snapshot() }
}
