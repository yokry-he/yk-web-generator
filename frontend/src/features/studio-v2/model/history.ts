import { computed, shallowReactive, type ShallowRef } from 'vue'
import type { Portfolio } from './index'

const historyLimit = 40
const mergeWindowMs = 700

// 外部草稿由调用方先用 isPortfolio 校验。历史只保存不可变引用，不遍历或复制图片。
export function useHistory(doc: ShallowRef<Portfolio>) {
  const past = shallowReactive<Portfolio[]>([])
  const future = shallowReactive<Portfolio[]>([])
  let lastKey: string | undefined
  let lastTime = 0

  function change(next: Portfolio, mergeKey?: string): void {
    if (next === doc.value) return

    const now = Date.now()
    const elapsed = now - lastTime
    // 连续输入只保留第一次修改前的文档，时间窗口从最近一次修改重新计算。
    const merge = mergeKey !== undefined && mergeKey === lastKey && elapsed >= 0 && elapsed <= mergeWindowMs
    if (!merge) {
      past.push(doc.value)
      if (past.length > historyLimit) past.shift()
    }
    future.length = 0
    lastKey = mergeKey
    lastTime = now
    doc.value = next
  }

  function move(from: Portfolio[], to: Portfolio[]): void {
    const next = from.pop()
    if (!next) return
    lastKey = undefined
    to.push(doc.value)
    doc.value = next
  }

  function clear(): void {
    past.length = 0
    future.length = 0
    lastKey = undefined
  }

  return {
    change,
    undo: () => move(past, future),
    redo: () => move(future, past),
    clear,
    canUndo: computed(() => past.length > 0),
    canRedo: computed(() => future.length > 0),
  }
}
