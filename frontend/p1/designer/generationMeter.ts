import { reactive } from 'vue'
import type { Usage } from './aiProvider'

// 仅统计本标签页内发起的产品端请求。不记录提示、结果或密钥；不推算计费和套餐余额。
export function createMeter() {
  const state = reactive({
    calls: 0, running: false, failed: 0, stopped: 0, unknown: 0,
    tokens: 0, limit: null as number | null,
    get blocked(): boolean { return this.limit !== null && this.tokens >= this.limit },
  })
  function begin() {
    if (state.running || state.blocked) return
    state.running = true
    state.calls++
    let settled = false
    // 超时、主动中止和异步结束可以先后发生，只有首次结算有效。
    return (status: 'done' | 'failed' | 'stopped', usage?: Usage) => {
      if (settled) return
      settled = true
      state.running = false
      if (status !== 'done') state[status]++
      if (status === 'done' && usage) state.tokens += usage.input + usage.output
      else state.unknown++
    }
  }
  return { state, begin }
}

let current: { owner: string; meter: ReturnType<typeof createMeter> } | undefined
export function meterFor(owner: string) {
  if (!current || current.owner !== owner) current = { owner, meter: createMeter() }
  return current.meter
}
