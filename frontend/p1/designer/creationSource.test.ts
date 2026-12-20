// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authSession } from '../../src/features/auth/session'
import type { CreationTask } from './creationPlan'
import CreationSource from './CreationSource.vue'
import ProposalThread from './ProposalThread.vue'
import { handoffLimit } from './handoff'

vi.mock('../repository', () => ({ accountMode: true }))
vi.mock('../../src/features/auth/session', () => ({
  authSession: { state: { value: { session: { user: { id: 'test' } } } }, request: vi.fn() },
}))
vi.mock('naive-ui', async (original) => ({
  ...(await original<typeof import('naive-ui')>()),
  useMessage: () => ({ success: vi.fn() }),
}))

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const request = '只返回提案 JSON。\n参考资料：<b>标题</b>'
function setup(taskType: CreationTask = 'pages', ready = true) {
  const wrapper = mount(CreationSource, {
    attachTo: document.body,
    props: { taskType, request, ready, offline: taskType === 'writing' ? undefined : () => '快速草案' },
    slots: { prompt: '要求输入区', rules: '本机规则选项' },
  })
  const button = (name: string) => wrapper.findAll('button').find((item) => item.text() === name)!
  const click = (name: string) => button(name).trigger('click')
  const field = () => wrapper.get<HTMLTextAreaElement>('textarea[aria-label="DSH 回复 JSON"]')
  const preview = () => wrapper.get('.creation-request').element.textContent!
  const id = () => /"requestId":"([^"]+)"/.exec(preview())![1]
  const review = async (text: string) => {
    await field().setValue(text)
    await click('审阅提案')
  }
  return { wrapper, button, click, field, preview, id, review }
}

describe('创作来源与 DSH 交接', () => {
  it.each([
    ['pages', { pages: [] }],
    ['blocks', { pages: [] }],
    ['writing', { changes: [] }],
    ['redesign', { styles: [] }],
    ['flow', { flows: [] }],
  ] as const)('%s 只主动写入所见请求，审阅时仅回传内部提案', async (task, proposal) => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const read = vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('')
    const fetch = vi.fn()
    const model = { availability: vi.fn().mockResolvedValue('available'), create: vi.fn() }
    vi.stubGlobal('LanguageModel', model)
    vi.stubGlobal('fetch', fetch)
    const { wrapper, button, click, preview, id, review } = setup(task)
    await click('DSH 交接')
    expect(button('DSH 交接').attributes('aria-pressed')).toBe('true')
    expect(wrapper.text()).toContain('要求输入区')
    expect(wrapper.get('details').element.open).toBe(true)
    expect(preview()).toContain(request)
    expect(write).not.toHaveBeenCalled()
    await click('复制 DSH 请求')
    expect(write).toHaveBeenCalledExactlyOnceWith(preview())
    const reply = JSON.stringify({ requestId: id(), proposal })
    expect(wrapper.emitted('result')).toBeUndefined()
    await review('```json\n' + reply + '\n```')
    expect(wrapper.emitted('result')).toEqual([[JSON.stringify(proposal)]])
    expect(wrapper.emitted('busy')).not.toContainEqual([true])
    expect(read).not.toHaveBeenCalled()
    // 改写任务默认打开本机生成，只有这个初始来源需要检测本机能力。
    expect(model.availability).toHaveBeenCalledTimes(task === 'writing' ? 1 : 0)
    expect(model.create).not.toHaveBeenCalled()
    expect(authSession.request).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('请求改回原文、同文换任务、切回来源或重开面板均不能复用旧回复', async () => {
    const { wrapper, click, field, id, review } = setup()
    await click('DSH 交接')
    const old = JSON.stringify({ requestId: id(), proposal: { pages: [] } })
    await field().setValue(old)
    await wrapper.setProps({ request: '另一份请求' })
    expect(field().element.value).toBe('')
    await wrapper.setProps({ request })
    await review(old)
    expect(wrapper.get('[role="alert"]').text()).toContain('请求编号不匹配')
    const current = id()
    await wrapper.setProps({ taskType: 'blocks' })
    expect(id()).not.toBe(current)
    expect(field().element.value).toBe('')
    const next = id()
    await click('手动导入')
    await click('DSH 交接')
    expect(id()).not.toBe(next)
    expect(wrapper.emitted('result')).toBeUndefined()
    wrapper.unmount()
    const reopened = setup()
    await reopened.click('DSH 交接')
    await reopened.review(old)
    expect(reopened.wrapper.get('[role="alert"]').text()).toContain('请求编号不匹配')
    expect(reopened.wrapper.emitted('result')).toBeUndefined()
  })

  it('未就绪不提供交接内容；拒绝过长或错误回复，允许按原编号更正', async () => {
    const { wrapper, click, button, field, id, review } = setup('flow', false)
    await click('DSH 交接')
    expect(wrapper.find('.creation-copy').exists()).toBe(false)
    expect(field().element.disabled).toBe(true)
    await wrapper.setProps({ ready: true })
    const reply = JSON.stringify({ requestId: id(), proposal: { flows: [] } })
    await field().setValue(reply.padEnd(handoffLimit + 1))
    expect(wrapper.get('[role="alert"]').text()).toContain('过长')
    expect(button('审阅提案').element.disabled).toBe(true)
    await review('说明：' + reply)
    expect(wrapper.emitted('result')).toBeUndefined()
    await review(reply)
    expect(wrapper.emitted('result')).toEqual([['{"flows":[]}']])
    await wrapper.setProps({ ready: false })
    expect(field().element.value).toBe('')
    expect(wrapper.find('.creation-request').exists()).toBe(false)
    expect(wrapper.emitted('reset')).toBeDefined()
  })

  it('复制被拒绝后选中完整请求，旧复制结果不能污染新请求', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('拒绝'))
    const { wrapper, click, preview } = setup()
    await click('DSH 交接')
    await click('复制 DSH 请求')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('手动复制')
    expect(document.activeElement).toBe(wrapper.get('.creation-request').element)
    expect(window.getSelection()?.toString()).toBe(preview())
    let fail!: () => void
    write.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject
        }),
    )
    await click('复制 DSH 请求')
    await wrapper.setProps({ request: '新请求' })
    fail()
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('快速、本机、远端和手动导入仍相互独立，手动导入不需要编号', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const { wrapper, click, button, preview, field } = setup()
    expect(wrapper.text()).toContain('本机规则选项')
    await click('预览草案')
    await click('本机生成')
    expect(preview()).toBe(request)
    expect(button('生成提案').element.disabled).toBe(true)
    vi.mocked(authSession.request).mockResolvedValueOnce(Response.json({ enabled: true, model: 'deepseek-flash' }))
    await click('DeepSeek')
    await flushPromises()
    expect(authSession.request).toHaveBeenCalledOnce()
    expect(wrapper.text()).toContain('同意将本次请求发送至 DeepSeek')
    expect(button('生成提案').element.disabled).toBe(true)
    await click('手动导入')
    await click('复制请求')
    expect(write).toHaveBeenCalledExactlyOnceWith(request)
    const manual = () => wrapper.get<HTMLTextAreaElement>('textarea[aria-label="提案 JSON"]')
    await manual().setValue('{"pages":[]}')
    await click('审阅提案')
    await click('DSH 交接')
    expect(field().element.value).toBe('')
    await field().setValue('DSH 草稿')
    await click('手动导入')
    expect(manual().element.value).toBe('{"pages":[]}')
    expect(wrapper.emitted('result')).toEqual([['快速草案'], ['{"pages":[]}']])
  })

  it('换肤续改需逐轮授权，停止后即使收到完整终帧也不再采纳', async () => {
    const json = '{"tokens":[{"key":"T1","value":"#114466"}]}'
    const review = vi.fn(() => ({ json, lines: [{ key: 'T1', label: '内部标签', after: '#114466' }] }))
    const posts: RequestInit[] = []
    let complete!: () => void
    const response = () => new Response(
      JSON.stringify({ delta: json }) + '\n' + JSON.stringify({ done: true, usage: { input: 30, output: 10 } }) + '\n',
      { headers: { 'Content-Type': 'application/x-ndjson' } },
    )
    vi.mocked(authSession.request).mockImplementation(async (_, init) => {
      if (init?.method !== 'POST') return Response.json({ enabled: true, model: 'deepseek-flash' })
      posts.push(init)
      if (posts.length === 1) return response()
      return new Promise<Response>((resolve) => { complete = () => resolve(response()) })
    })
    const wrapper = mount(ProposalThread, {
      props: {
        taskType: 'theme', range: 'theme', request: '先试蓝色', instruction: '先试蓝色',
        initialMode: 'remote', ready: true, reviewing: true, review,
      },
    })
    const button = (label: string) => wrapper.findAll('button').find((item) => item.text() === label)!
    const authorize = async () => {
      await wrapper.get('[role="checkbox"]').trigger('click')
      await button('生成提案').trigger('click')
      await flushPromises()
    }
    await flushPromises()
    expect(button('生成提案').element.disabled).toBe(true)
    await authorize()
    expect(review).toHaveBeenCalledExactlyOnceWith(json)
    await button('继续修改').trigger('click')
    await wrapper.setProps({ request: '换成绿色', instruction: '换成绿色' })
    await flushPromises()
    expect(button('生成提案').element.disabled).toBe(true)
    expect(posts).toHaveLength(1)
    await authorize()
    expect(posts).toHaveLength(2)
    const { prompt } = JSON.parse(String(posts[1].body))
    expect(prompt).toContain('换成绿色')
    expect(prompt).toContain(json)
    expect(prompt).not.toMatch(/内部标签|先试蓝色/)
    await button('停止生成').trigger('click')
    expect(posts[1].signal?.aborted).toBe(true)
    complete()
    await flushPromises()
    expect(review).toHaveBeenCalledOnce()
    expect(wrapper.text()).toContain('方案记录 · 1')
    expect(wrapper.find('.thread-reply').exists()).toBe(false)
  })
})
