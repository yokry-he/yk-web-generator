import { projectRows } from './dataset'
import type { WidgetConfig } from './model'
import { fetchPublicDataset } from './publicDataset'

type Task = {
  result: ReturnType<typeof fetchPublicDataset>
  controller: AbortController
  users: number
}
const pending = new Map<string, Task>()

// 同一页的多个表格、图表可以用不同列展示同一来源，仅读取一次响应，不跨会话缓存。
export async function feedRows(data: NonNullable<WidgetConfig['dataset']>, kind: WidgetConfig['kind'], signal: AbortSignal) {
  signal.throwIfAborted()
  const path = '/api/public/datasets/' + data.feed
  let task = pending.get(path)
  if (!task) {
    const controller = new AbortController()
    task = { controller, result: fetchPublicDataset(path, controller.signal, true), users: 0 }
    pending.set(path, task)
  }
  const current = task
  current.users++
  function release() {
    if (--current.users === 0) {
      pending.delete(path)
      current.controller.abort()
    }
  }
  signal.addEventListener('abort', release, { once: true })
  try {
    const rows = await current.result
    signal.throwIfAborted()
    if (!rows.rows.length) return []
    return projectRows(rows, data.label, data.value, kind)
  } finally {
    signal.removeEventListener('abort', release)
    if (!signal.aborted) release()
  }
}
