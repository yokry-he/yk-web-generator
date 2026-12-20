// @vitest-environment happy-dom
import { effectScope, isShallow } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useDraft } from './index'
import { readDraft, writeDraft } from './storage'

vi.mock('./storage', () => ({ readDraft: vi.fn(), writeDraft: vi.fn(), listDrafts: vi.fn() }))

const initial = { title: '示例' }
const local = { title: '山野工作室' }
const remote = { title: '另一页' }
const row = { owner: '用户', id: '项目', title: remote.title, updatedAt: 1, doc: remote }
const valid = (value: unknown): value is typeof initial =>
  typeof (value as typeof initial)?.title === 'string'
const read = vi.mocked(readDraft)
const write = vi.mocked(writeDraft)
let scope: ReturnType<typeof effectScope>

function setup() {
  return scope.run(() => useDraft('用户', '项目', initial, valid))!
}

beforeEach(() => {
  scope = effectScope()
  vi.useFakeTimers()
  read.mockResolvedValue(undefined)
  write.mockResolvedValue(true)
})

afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('空记录不落盘，浅监听只防抖保存最后一次替换', async () => {
  const { status, doc, flush } = setup()
  expect(status.value).toBe('loading')
  expect(await flush()).toBe(true)
  expect(status.value).toBe('saved')
  expect(doc.value).toBe(initial)
  expect(isShallow(doc)).toBe(true)
  doc.value = remote
  expect(status.value).toBe('unsaved')
  await vi.advanceTimersByTimeAsync(300)
  doc.value = local
  await vi.advanceTimersByTimeAsync(300)
  expect(write).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(100)
  expect(write).toHaveBeenCalledExactlyOnceWith('用户', '项目', valid, 0, local)
  expect(status.value).toBe('saved')
})

it('并发 flush 串行写入，旧提交不能把新编辑标成已保存', async () => {
  read.mockResolvedValueOnce({ ...row, revision: 3 })
  const { status, doc, flush } = setup()
  await flush()
  expect(doc.value).toEqual(remote)
  doc.value = initial
  const first = flush()
  expect(status.value).toBe('saving')
  doc.value = local
  expect(await Promise.all([first, flush()])).toEqual([true, true])
  expect(write.mock.calls.map(call => call.slice(3))).toEqual([[3, initial], [4, local]])
  expect(status.value).toBe('saved')
})

it('首次读取途中已编辑，有旧稿时保留本地并阻止覆盖，只有 reload 能接受旧稿', async () => {
  read.mockResolvedValue({ ...row, revision: 1 })
  const { doc, flush, retry, reload, status } = setup()
  doc.value = local
  expect(await flush()).toBe(false)
  await retry()
  expect(status.value).toBe('conflict')
  expect(doc.value).toBe(local)
  expect(write).not.toHaveBeenCalled()
  await reload()
  expect(doc.value).toEqual(remote)
  expect(status.value).toBe('saved')
})

it('存储恢复后重试首次读取，不丢失离线编辑', async () => {
  read.mockRejectedValueOnce(new Error('存储不可用'))
  const { doc, flush, retry, status } = setup()
  expect(await flush()).toBe(false)
  expect(status.value).toBe('error')
  doc.value = local
  await retry()
  expect(read).toHaveBeenCalledTimes(2)
  expect(write).toHaveBeenCalledExactlyOnceWith('用户', '项目', valid, 0, local)
  expect(status.value).toBe('saved')
})

it('写失败和重新读取失败都保留本地，重试不能跳过原修订检查', async () => {
  read.mockResolvedValueOnce({ ...row, revision: 2 })
  const { doc, flush, reload, retry, status } = setup()
  await flush()
  doc.value = local
  write.mockRejectedValueOnce(new Error('空间不足'))
  expect(await flush()).toBe(false)
  expect(status.value).toBe('error')
  read.mockRejectedValueOnce(new Error('损坏'))
  await reload()
  expect(status.value).toBe('error')
  expect(doc.value).toBe(local)
  write.mockResolvedValueOnce(false)
  await retry()
  expect(write).toHaveBeenLastCalledWith('用户', '项目', valid, 2, local)
  expect(status.value).toBe('conflict')
  doc.value = initial
  await vi.runAllTimersAsync()
  expect(await flush()).toBe(false)
  expect(write).toHaveBeenCalledTimes(2)
})

it('仅未保存时拦截退出；隐藏和作用域销毁时立即保存并移除监听', async () => {
  const { doc, flush } = setup()
  await flush()
  const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  expect(leave()).toBe(true)
  doc.value = local
  expect(leave()).toBe(false)
  await vi.advanceTimersByTimeAsync(0)
  expect(write).toHaveBeenCalledTimes(1)
  expect(leave()).toBe(true)
  doc.value = remote
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(0)
  expect(write).toHaveBeenCalledTimes(2)
  doc.value = initial
  scope.stop()
  expect(leave()).toBe(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(write).toHaveBeenCalledTimes(3)
})
