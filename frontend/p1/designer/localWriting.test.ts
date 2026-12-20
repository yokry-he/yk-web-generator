import { afterEach, describe, expect, it, vi } from 'vitest'
import { canWriteLocally, writeLocally } from './localWriting'

const prompt = '仅调整标题，不改变事实'
const output = '{"changes":[{"key":"T1","text":"调整后文案"}]}'
const chinese = {
  expectedInputs: [{ type: 'text', languages: ['zh'] }],
  expectedOutputs: [{ type: 'text', languages: ['zh'] }],
}
const cancelled = { name: 'AbortError', message: '已取消本地文案生成' }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function install(status = 'available') {
  const session = { prompt: vi.fn(async () => output), destroy: vi.fn() }
  const model = { availability: vi.fn(async () => status), create: vi.fn(async () => session) }
  vi.stubGlobal('LanguageModel', model)
  return { model, session }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('本地文案能力探测', () => {
  it('导入不触发探测，显式探测只检查中文输入输出，不创建会话或请求网络', async () => {
    const { model, session } = install()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    vi.resetModules()
    const adapter = await import('./localWriting')
    expect(model.availability).not.toHaveBeenCalled()
    expect(await adapter.canWriteLocally()).toBe(true)
    expect(model.availability).toHaveBeenCalledExactlyOnceWith(chinese)
    expect(model.create).not.toHaveBeenCalled()
    expect(session.prompt).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('旧浏览器或不完整实现直接返回不可用', async () => {
    for (const candidate of [undefined, {}, { availability: async () => 'available' }, { create: vi.fn() }]) {
      vi.stubGlobal('LanguageModel', candidate)
      expect(await canWriteLocally()).toBe(false)
      await expect(writeLocally(prompt, new AbortController().signal)).rejects.toThrow('中文本地模型')
    }
  })

  it.each(['downloadable', 'downloading', 'unavailable', 'unknown', 'AVAILABLE', ''])(
    '状态为 %s 时不下载、不创建、不回退语言',
    async (status) => {
      const { model } = install(status)
      expect(await canWriteLocally()).toBe(false)
      await expect(writeLocally(prompt, new AbortController().signal)).rejects.toThrow('中文本地模型')
      expect(model.availability.mock.calls).toEqual([[chinese], [chinese]])
      expect(model.create).not.toHaveBeenCalled()
    },
  )

  it('不缓存上一次可用状态，探测异常不透传原因', async () => {
    const { model } = install()
    expect(await canWriteLocally()).toBe(true)
    model.availability.mockResolvedValueOnce('downloadable').mockRejectedValue(new Error(prompt))
    await expect(writeLocally(prompt, new AbortController().signal)).rejects.toThrow('中文本地模型')
    expect(await canWriteLocally()).toBe(false)
    await expect(writeLocally(prompt, new AbortController().signal)).rejects.toThrow('当前浏览器没有可用的中文本地模型')
    expect(model.create).not.toHaveBeenCalled()
  })
})

describe('单次本地文案生成', () => {
  it('同一语言配置和信号，响应约束为封闭的纯 JSON 对象；返回原文并销毁', async () => {
    const { model, session } = install()
    const { signal } = new AbortController()
    const remove = vi.spyOn(signal, 'removeEventListener')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const raw = '  ' + output + '\n'
    session.prompt.mockResolvedValueOnce(raw)
    expect(await writeLocally(prompt, signal)).toBe(raw)
    expect(model.availability).toHaveBeenCalledExactlyOnceWith(chinese)
    expect(model.create).toHaveBeenCalledExactlyOnceWith({ ...chinese, signal })
    expect(session.prompt).toHaveBeenCalledExactlyOnceWith(prompt, {
      signal,
      responseConstraint: {
        type: 'object', required: ['changes'], additionalProperties: false,
        properties: {
          changes: {
            type: 'array', minItems: 1, maxItems: 12,
            items: {
              type: 'object', required: ['key', 'text'], additionalProperties: false,
              properties: {
                key: { type: 'string', pattern: '^T[1-9][0-9]*$' },
                text: { type: 'string', minLength: 1, maxLength: 500 },
              },
            },
          },
        },
      },
    })
    expect(session.destroy).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('不解析或修补模型输出，排除空白请求；不同请求独立创建会话', async () => {
    const { model, session } = install()
    const { signal } = new AbortController()
    await expect(writeLocally('  ', signal)).rejects.toThrow('请输入')
    expect(model.availability).not.toHaveBeenCalled()
    session.prompt.mockResolvedValueOnce('不是 JSON')
    expect(await writeLocally(prompt, signal)).toBe('不是 JSON')
    expect(await writeLocally(prompt, signal)).toBe(output)
    expect(model.create).toHaveBeenCalledTimes(2)
    expect(session.destroy).toHaveBeenCalledTimes(2)
  })

  it.each(['create', 'prompt', 'destroy'] as const)('%s 异常不暴露提示、原始错误或会话信息', async (stage) => {
    const { model, session } = install()
    const error = new Error('私密信息：' + prompt)
    if (stage === 'create') model.create.mockRejectedValue(error)
    if (stage === 'prompt') session.prompt.mockRejectedValue(error)
    if (stage === 'destroy') session.destroy.mockImplementation(() => { throw error })
    const result = writeLocally(prompt, new AbortController().signal)
    await expect(result).rejects.toThrow(/^本地文案生成失败，请重试或手动编辑$/)
    await expect(result).rejects.not.toHaveProperty('cause')
    expect(session.destroy).toHaveBeenCalledTimes(stage === 'create' ? 0 : 1)
  })
})

describe('取消和迟到结果', () => {
  it('调用前取消，不探测、不转发取消原因', async () => {
    const { model } = install()
    const controller = new AbortController()
    controller.abort(prompt)
    await expect(writeLocally(prompt, controller.signal)).rejects.toMatchObject(cancelled)
    expect(model.availability).not.toHaveBeenCalled()
  })

  it('探测未完成即可取消，迟到的 available 不会创建会话', async () => {
    const { model } = install()
    const status = deferred<string>()
    model.availability.mockReturnValueOnce(status.promise)
    const controller = new AbortController()
    const result = writeLocally(prompt, controller.signal)
    expect(model.availability).toHaveBeenCalledTimes(1)
    controller.abort()
    await expect(result).rejects.toMatchObject(cancelled)
    status.resolve('available')
    // 等迟到的探测以及后续 Promise 回调全部执行完，再断言没有创建。
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(model.create).not.toHaveBeenCalled()
  })

  it('创建过程中卸载，即使浏览器忽略中止也销毁迟到会话且不发送提示', async () => {
    const { model, session } = install()
    const ready = deferred<typeof session>()
    const started = deferred<void>()
    model.create.mockImplementationOnce(() => {
      started.resolve()
      return ready.promise
    })
    const controller = new AbortController()
    const result = writeLocally(prompt, controller.signal)
    await started.promise
    controller.abort(new Error(prompt))
    await expect(result).rejects.toMatchObject(cancelled)
    ready.resolve(session)
    await ready.promise
    expect(session.prompt).not.toHaveBeenCalled()
    expect(session.destroy).toHaveBeenCalledTimes(1)
  })

  it('提示尚未返回即释放，过期响应不影响新会话', async () => {
    const { session } = install()
    const started = deferred<void>()
    const late = deferred<string>()
    session.prompt.mockImplementationOnce(() => {
      started.resolve()
      return late.promise
    })
    const controller = new AbortController()
    const result = writeLocally(prompt, controller.signal)
    await started.promise
    controller.abort()
    await expect(result).rejects.toMatchObject(cancelled)
    expect(session.destroy).toHaveBeenCalledTimes(1)
    const next = install().session
    late.resolve('过期文案')
    expect(await writeLocally(prompt, new AbortController().signal)).toBe(output)
    expect(session.destroy).toHaveBeenCalledTimes(1)
    expect(next.destroy).toHaveBeenCalledTimes(1)
  })

  it('响应已完成但返回调用方前取消，仍拒绝结果', async () => {
    const { session } = install()
    const controller = new AbortController()
    session.destroy.mockImplementation(() => controller.abort(prompt))
    await expect(writeLocally(prompt, controller.signal)).rejects.toMatchObject(cancelled)
    expect(session.destroy).toHaveBeenCalledTimes(1)
  })
})
