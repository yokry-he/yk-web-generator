import { reactive } from 'vue'
import type { ProposalTask, StudioModel, Usage } from './aiProvider'

function counters() {
  return {
    calls: 0, failed: 0, stopped: 0, unknown: 0, input: 0, output: 0,
  }
}
type RequestCost = { task: ProposalTask; model: StudioModel; estimate: number }
type Breakdown = Pick<RequestCost, 'task' | 'model'> & ReturnType<typeof counters>

// 仅统计本标签页内发起的产品端请求。不记录提示、结果或密钥；不推算计费和套餐余额。
export function createMeter() {
  const state = reactive({
    ...counters(),
    running: false, limit: null as number | null, reserve: 512,
    breakdown: [] as Breakdown[],
    get tokens(): number { return this.input + this.output },
    get remaining(): number | null {
      return this.limit === null ? null : Math.max(0, this.limit - this.tokens)
    },
    get blocked(): boolean { return this.remaining === 0 },
  })
  function exceeds(estimate: number) {
    return state.remaining !== null && estimate + state.reserve > state.remaining
  }
  function begin(cost?: RequestCost) {
    if (state.running || state.blocked || (cost && exceeds(cost.estimate))) return
    const targets: ReturnType<typeof counters>[] = [state]
    if (cost) {
      const { task, model } = cost
      const rows = state.breakdown
      const row = rows.find(item => item.task === task && item.model === model)
      if (row) targets.push(row)
      else {
        rows.push({ ...counters(), task, model })
        targets.push(rows[rows.length - 1])
      }
    }
    state.running = true
    for (const target of targets) target.calls++
    let settled = false
    // 超时、主动中止和异步结束可以先后发生，只有首次结算有效。
    return (status: 'done' | 'failed' | 'stopped', usage?: Usage) => {
      if (settled) return
      settled = true
      for (const target of targets) {
        if (status !== 'done') target[status]++
        if (status === 'done' && usage) {
          target.input += usage.input
          target.output += usage.output
        } else target.unknown++
      }
      state.running = false
    }
  }
  return { state, begin, exceeds }
}

let current: { owner: string; meter: ReturnType<typeof createMeter> } | undefined
export function meterFor(owner: string) {
  if (!current || current.owner !== owner) current = { owner, meter: createMeter() }
  return current.meter
}
