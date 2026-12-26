import { afterEach, expect, it, vi } from 'vitest'
import { feedRows } from './feedRows'
import { makeNode, validateDesign } from './engine'

const data = { label: '月份', value: '营收', pageSize: 5, searchable: true, sortable: false, feed: 'monthly' }
afterEach(() => { vi.unstubAllGlobals() })

it('已发布的数据源允许零行，但错误响应仍是失败而非空结果', async () => {
  const signal = new AbortController().signal
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([], { status: 503 })))
  await expect(feedRows(data, 'table', signal)).resolves.toEqual([])
  await expect(feedRows(data, 'table', signal)).rejects.toThrow('503')
})

it('同源公开数据共享请求，取消某一个图表不影响另一个表格', async () => {
  const request = vi.fn(async () => Response.json([{ 月份: '一月', 营收: 102 }]))
  vi.stubGlobal('fetch', request)
  const a = new AbortController()
  const b = new AbortController()
  const first = feedRows(data, 'chart', a.signal)
  const second = feedRows(data, 'table', b.signal)
  a.abort()
  await expect(first).rejects.toThrow()
  await expect(second).resolves.toEqual([{ label: '一月', value: '102' }])
  expect(request).toHaveBeenCalledTimes(1)
  await expect(feedRows({ ...data, value: '缺失' }, 'table', b.signal)).rejects.toThrow('字段')
  expect(request).toHaveBeenCalledTimes(2)
})

it('数据源只允许标识符，不能在文档中保存请求地址', () => {
  const node = makeNode('widget')
  node.widget = { kind: 'table', items: [{ label: '五月', value: '56' }], dataset: { ...data } }
  const doc = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [node] }] }
  validateDesign(doc)
  for (const feed of ['../staff', '', 'a/b', 'a?secret', 'https://example.test']) {
    node.widget.dataset!.feed = feed
    expect(() => validateDesign(doc)).toThrow('数据源')
  }
})
