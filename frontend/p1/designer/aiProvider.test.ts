import { describe, expect, it, vi } from 'vitest'
import { modelChoices, readStream, remoteProvider, taskModels } from './aiProvider'
const encode = (s: string) => new TextEncoder().encode(s)
function stream(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of chunks) c.enqueue(chunk)
      c.close()
    },
  })
}
const signal = new AbortController().signal
describe('创作模型选择', () => {
  const flash = 'deepseek-flash'
  const pro = 'deepseek-v4-pro'
  it('按服务端默认值选择，仅保留当前可用型号', () => {
    expect(
      modelChoices({ enabled: true, model: pro, models: [pro, 'deepseek-v4-flash', flash, pro, 'unknown'] }),
    ).toEqual({
      preferred: pro,
      models: [flash, pro],
      selectable: true,
    })
    expect(modelChoices({ enabled: true, model: pro, models: [pro] })?.models).toEqual([pro])
    expect(modelChoices({ enabled: true, model: flash })).toEqual({
      preferred: flash,
      models: [flash],
      selectable: false,
    })
  })
  it('禁用、异常列表及未授权的默认值不能触发远端请求', () => {
    expect(modelChoices({ enabled: false, model: pro })).toBeUndefined()
    expect(modelChoices({ enabled: true, model: flash, models: flash })).toBeUndefined()
    expect(modelChoices({ enabled: true, model: flash, models: [pro] })).toBeUndefined()
    expect(modelChoices({ enabled: true, model: 'unknown' })).toBeUndefined()
  })
  it('按任务分开记录，切换账号后不沿用上个账号的选择', () => {
    taskModels('a').flow = pro
    taskModels('a').writing = flash
    expect(taskModels('a')).toEqual({ flow: pro, writing: flash })
    expect(taskModels('b')).toEqual({})
    expect(taskModels('a')).toEqual({})
  })
})
describe('AI 提案流', () => {
  it('合并拆包的多字节字符，并解析尾帧用量', async () => {
    const data = encode('{"delta":"山"}\n{"delta":"野"}\r\n{"done":true,"usage":{"input":29,"output":4}}')
    const progress = vi.fn()
    expect(await readStream(stream(data.slice(0, 11), data.slice(11)), signal, progress)).toEqual({
      json: '山野',
      usage: { input: 29, output: 4 },
    })
    expect(progress).toHaveBeenCalledWith(2)
  })
  it.each(['', '{"error":"内部故障"}', '非 JSON', '{"delta": []}', '{"done":true,"delta":"!"}'])(
    '拒绝不完整的结果 %s',
    async (tail) => {
      await expect(readStream(stream(encode('{"delta":"{}"}\n' + tail)), signal, vi.fn())).rejects.toThrow(
        '未收到完整提案',
      )
    },
  )
  it('限制输出，主动取消待处理流', async () => {
    await expect(
      readStream(stream(encode(JSON.stringify({ delta: 'x'.repeat(48001) }))), signal, vi.fn()),
    ).rejects.toThrow()
    const controller = new AbortController()
    const cancel = vi.fn()
    const operation = readStream(new ReadableStream({ cancel }), controller.signal, vi.fn())
    controller.abort()
    await expect(operation).rejects.toMatchObject({ name: 'AbortError' })
    expect(cancel).toHaveBeenCalledOnce()
  })
  it('离线演示没有远端发送路径', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('不应请求'))
    try {
      await expect(remoteProvider('')({ prompt: '本地', signal, progress: vi.fn() })).rejects.toThrow('登录状态')
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})
