import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dataLimit } from './dataset'
import { fetchPublicDataset, isDatasetFeed } from './publicDataset'

const prefix = '/api/public/datasets/'
const path = prefix + 'events-2026'
const headers = { 'Content-Type': 'application/json; charset=utf-8' }
const request = vi.fn<typeof fetch>()
const read = (source = path) => fetchPublicDataset(source, new AbortController().signal)

beforeEach(() => {
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  request.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('匿名读取公开快照', () => {
  it('仅允许 1 到 40 位的合法数据源标识，不接受任意路径和地址', async () => {
    for (const feed of ['a', 'x'.repeat(40), 'a-1', 'events-2026']) expect(isDatasetFeed(feed)).toBe(true)
    for (const feed of ['', 'x'.repeat(41), '2a', '-a', 'a_b', 'A', '中文', 'a ', '../a', 'a%2fb', 'a/b', 'a\\b'])
      await expect(read(prefix + feed)).rejects.toThrow('不允许')
    for (const address of ['/api/forms', '//example.org', 'https://example.org/', path + '?id=1', path + '#a'])
      await expect(read(address)).rejects.toThrow('不允许')
    expect(request).not.toHaveBeenCalled()
  })
  it('仅发送固定同源 GET，不携带账号、页面或草稿内容', async () => {
    request.mockResolvedValueOnce(new Response('[{"项目":"晨间","值":0}]', { headers }))
    expect(await read()).toEqual({ keys: ['项目', '值'], rows: [['晨间', 0]] })
    const [url, init] = request.mock.calls[0]
    expect(url).toBe(path)
    expect(init).toEqual({
      method: 'GET', credentials: 'omit', mode: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' }, cache: 'no-store', signal: expect.any(AbortSignal),
    })
  })
  it('退出访客页时取消未完成请求，已取消时不发起请求', async () => {
    const controller = new AbortController()
    request.mockImplementationOnce((_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('中止')))
    }))
    const pending = fetchPublicDataset(path, controller.signal)
    controller.abort()
    await expect(pending).rejects.toThrow('取消')
    await expect(fetchPublicDataset(path, controller.signal)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('非 JSON、空数组、非法结构和分块超限都不能导入', async () => {
    request.mockResolvedValueOnce(new Response('内部详情', { status: 403 }))
    await expect(read()).rejects.toThrow('HTTP 403')
    request.mockResolvedValueOnce(new Response('<html>'))
    await expect(read()).rejects.toThrow('application/json')
    for (const text of ['[]', '[{}]', '{}', 'a\tb\n1\t2', '[invalid']) {
      request.mockResolvedValueOnce(new Response(text, { headers }))
      await expect(read()).rejects.toThrow()
    }
    request.mockResolvedValueOnce(new Response('大'.repeat(Math.ceil(dataLimit / 3)), { headers }))
    await expect(read()).rejects.toThrow('256 KB')
  })
  it('网络错误不泄露响应细节，超时中止请求', async () => {
    request.mockRejectedValueOnce(new Error('内部详情'))
    await expect(read()).rejects.toThrow(/^无法读取公开接口，请检查网络和响应格式$/)
    vi.useFakeTimers()
    request.mockImplementationOnce((_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('中止')))
    }))
    const pending = expect(read()).rejects.toThrow('超时')
    await vi.advanceTimersByTimeAsync(10000)
    await pending
  })
})
