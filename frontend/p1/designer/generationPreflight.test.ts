// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { NSelect } from 'naive-ui'
import { authSession } from '../../src/features/auth/session'
import { inspectContext, requestBody } from './generationPreflight'
import { createMeter, meterFor } from './generationMeter'
import { remoteProvider } from './aiProvider'
import CreationSource from './CreationSource.vue'

const mockUser = vi.hoisted(() => ({ id: 'panel' }))
vi.mock('../repository', () => ({ accountMode: true }))
vi.mock('../../src/features/auth/session', () => ({
  authSession: { state: { value: { session: { user: mockUser } } }, request: vi.fn() },
}))
vi.mock('naive-ui', async (original) => ({
  ...(await original<typeof import('naive-ui')>()), useMessage: () => ({ success: vi.fn() }),
}))
enableAutoUnmount(afterEach)
afterEach(() => {
  mockUser.id = 'panel'
  vi.useRealTimers()
  vi.resetAllMocks()
  meterFor('other')
})
const flash = 'deepseek-flash'
const pro = 'deepseek-v4-pro'
const api = vi.mocked(authSession.request)

it('按 UTF-8 检查正文和转义后请求包，旧服务不增加字段', async () => {
  const exact = '界'.repeat(10922) + 'ab'
  expect(inspectContext(exact)).toMatchObject({ issue: '', bytes: 32768 })
  expect(inspectContext(exact + 'x').issue).toContain('32 KiB')
  expect(inspectContext('"'.repeat(32768), pro).issue).toContain('64 KiB')
  expect(inspectContext('  ').issue).not.toBe('')
  expect(inspectContext('abcd中文').estimate).toBe(3)
  expect(JSON.parse(requestBody('旧版'))).toEqual({ prompt: '旧版' })
  await expect(remoteProvider('panel', pro)({
    prompt: exact + 'x', signal: new AbortController().signal, progress: vi.fn(),
  })).rejects.toThrow('32 KiB')
  expect(api).not.toHaveBeenCalled()
})

it('预留与估算只参与准入，恰好够时允许，按任务和型号结算且不重复记账', () => {
  const { state, begin } = createMeter()
  state.limit = 1000
  state.reserve = 200
  const cost = { task: 'pages', model: flash, estimate: 800 } as const
  expect(begin({ ...cost, estimate: 801 })).toBeUndefined()
  expect(state.calls).toBe(0)
  const done = begin(cost)!
  expect(begin(cost)).toBeUndefined()
  done('done', { input: 50, output: 100 })
  done('failed')
  expect(state.remaining).toBe(850)
  expect(begin(cost)).toBeUndefined()
  state.limit = null
  const stop = begin(cost)!
  stop('stopped')
  stop('done', { input: 80, output: 80 })
  begin({ ...cost, model: pro })!('failed')
  begin({ ...cost, task: 'theme' })!('done')
  expect(state).toMatchObject({ calls: 4, unknown: 3, failed: 1, stopped: 1, tokens: 150 })
  expect(state.breakdown).toMatchObject([
    { task: 'pages', model: flash, calls: 2, stopped: 1, input: 50, output: 100 },
    { task: 'pages', model: pro, failed: 1 },
    { task: 'theme', model: flash, unknown: 1 },
  ])
})

async function panel() {
  api.mockResolvedValueOnce(Response.json({ enabled: true, model: flash, models: [flash, pro] }))
  const wrapper = mount(CreationSource, {
    props: { initialMode: 'remote', request: '写标题', ready: true, taskType: 'pages' },
  })
  await flushPromises()
  const consent = () => wrapper.get('[role="checkbox"]').trigger('click')
  const button = (name: string) => wrapper.findAll('button').find(el => el.text() === name)!
  const model = () => wrapper.findAllComponents(NSelect)[0]
  return { wrapper, consent, button, model }
}

it('同一面板切换任务恢复独立选择，改变型号、预算和请求都撤销授权', async () => {
  const { wrapper, consent, button, model } = await panel()
  await consent()
  model().vm.$emit('update:value', pro)
  await flushPromises()
  expect(button('生成提案').element.disabled).toBe(true)
  await wrapper.setProps({ taskType: 'audit' })
  expect(model().props('value')).toBe(flash)
  await wrapper.setProps({ taskType: 'pages' })
  expect(model().props('value')).toBe(pro)
  await consent()
  expect(button('生成提案').element.disabled).toBe(false)
  meterFor('panel').state.limit = 5000
  await flushPromises()
  expect(button('生成提案').element.disabled).toBe(true)
  await consent()
  await wrapper.setProps({ request: '页'.repeat(4500) })
  expect(wrapper.text()).toContain('超过剩余预算')
  expect(button('生成提案').element.disabled).toBe(true)
  expect(api).toHaveBeenCalledOnce()
})

it('授权后账号变化，不发请求也不计入用量', async () => {
  const { wrapper, consent, button } = await panel()
  await consent()
  mockUser.id = 'changed'
  await button('生成提案').trigger('click')
  expect(wrapper.text()).toContain('登录状态已变更')
  expect(wrapper.text()).not.toContain('本次用量未知')
  expect(api).toHaveBeenCalledOnce()
  expect(meterFor('panel').state.calls).toBe(0)
})

it.each(['停止', '超时'] as const)('%s后不自动重试，不接收迟到的终帧', async (action) => {
  const { wrapper, consent, button } = await panel()
  vi.useFakeTimers()
  let reply!: (response: Response) => void
  api.mockReturnValueOnce(new Promise<Response>(resolve => { reply = resolve }))
  await consent()
  await button('生成提案').trigger('click')
  if (action === '停止') await button('停止生成').trigger('click')
  else await vi.advanceTimersByTimeAsync(60000)
  expect(wrapper.text()).toContain(action === '停止' ? '已停止生成' : '生成超时')
  expect(api.mock.calls[1][1]?.signal?.aborted).toBe(true)
  reply(new Response('{"delta":"{}"}\n{"done":true,"usage":{"input":20,"output":1}}', {
    headers: { 'Content-Type': 'application/x-ndjson' },
  }))
  vi.useRealTimers()
  await flushPromises()
  expect(wrapper.emitted('result')).toBeUndefined()
  expect(api).toHaveBeenCalledTimes(2)
  expect(meterFor('panel').state).toMatchObject({
    calls: 1, unknown: 1, tokens: 0, running: false, failed: action === '停止' ? 0 : 1,
  })
})
