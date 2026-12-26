// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import FormBlock from './FormBlock.vue'
import FormEditor from './FormEditor.vue'
import type { FormConfig } from './model'
import { liveSite } from './visitor'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

const config: FormConfig = {
  fields: [
    { id: '__proto__', kind: 'text', label: '姓名', required: true },
    { id: 'mail', kind: 'email', label: '邮箱', required: false },
    { id: 'note', kind: 'textarea', label: '留言', required: false },
  ],
  submit: '发送',
  success: '收到',
}
const receipt = () => Response.json({ id: 'r1', createdAt: '2026-06-12T11:30:00Z' })

function setup(live = false, owner = false) {
  const records = owner ? { access: 'owner', workflow: 'review', name: '申请' } as const : undefined
  const wrapper = mount(FormBlock, {
    props: { preview: true, config: { ...config, records }, formId: 'apply' },
    attachTo: document.body,
    global: { provide: live ? { [liveSite]: {} } : {} },
  })
  const name = wrapper.get<HTMLInputElement>('input')
  const email = wrapper.get<HTMLInputElement>('input[type="email"]')
  const note = wrapper.get<HTMLTextAreaElement>('textarea')
  async function submit() {
    await wrapper.get('form').trigger('submit')
    await flushPromises()
  }
  return { wrapper, name, email, note, submit }
}

it('只校验当前字段，提交后可按错误索引跳转，改正后移除关联', async () => {
  const { wrapper, name, email, submit } = setup()
  await email.setValue('a@' + 'x'.repeat(64))
  expect(wrapper.findAll('[role="alert"]')).toHaveLength(1)
  await name.trigger('blur')
  expect(name.attributes('aria-invalid')).toBe('true')
  await submit()
  expect(document.activeElement).toBe(name.element)
  await wrapper.findAll('.form-block-jump')[1].trigger('click')
  expect(document.activeElement).toBe(email.element)
  expect(document.getElementById(email.attributes('aria-describedby')!)?.textContent).toContain('有效的邮箱')
  await email.setValue('a'.repeat(253) + '@b')
  expect(email.attributes('aria-invalid')).toBe('true')
  await email.setValue('a'.repeat(252) + '@b')
  expect(email.attributes('aria-invalid')).toBe('false')
  expect(wrapper.findAll('.form-block-jump')).toHaveLength(1)
  await email.setValue('')
  await name.setValue('林')
  expect(wrapper.find('.form-block-summary').exists()).toBe(false)
})

it('预览按 Go 去除首尾空白、校验码点与控制字符，仅成功时模拟一条本人记录', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch')
  const { wrapper, name, note, submit } = setup(false, true)
  await name.setValue('\u0085　')
  await note.setValue('x\u007fy')
  await submit()
  expect(wrapper.findAll('[role="alert"]')).toHaveLength(2)
  await name.setValue('a\tb')
  expect(wrapper.text()).toContain('控制字符')
  await name.setValue('𠮷'.repeat(501))
  await note.setValue('林'.repeat(2001))
  await submit()
  expect(wrapper.text()).toContain('501 / 500')
  expect(wrapper.text()).toContain('2001 / 2000')
  expect(wrapper.emitted('success')).toBeUndefined()
  await name.setValue(' \u0085' + '𠮷'.repeat(500) + '　')
  await note.setValue('a\t\n' + '字'.repeat(1997))
  const form = wrapper.get('form')
  await Promise.all([form.trigger('submit'), form.trigger('submit')])
  await nextTick()
  expect(wrapper.emitted('success')).toHaveLength(1)
  await wrapper.get('.records-action').trigger('click')
  expect(wrapper.findAll('.records-row')).toHaveLength(1)
  expect(wrapper.get('.records-value').element.textContent).toBe('𠮷'.repeat(500))
  expect(wrapper.get('.records-row').text()).toContain('待审核')
  await wrapper.get('.form-block-retry').trigger('click')
  expect(wrapper.get('input').element.value).toBe('')
  expect(wrapper.get('.form-block-count').text()).toBe('0 / 500')
  expect(fetch).not.toHaveBeenCalled()
})

it('访客不截断超限输入，服务端字段错误保留至本字段修改', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    Response.json({ message: '地址不可用', fieldId: 'mail' }, { status: 400 }),
  )
  const { wrapper, name, email, submit } = setup(true)
  await name.setValue('𠮷'.repeat(501))
  await submit()
  expect(fetch).not.toHaveBeenCalled()
  await name.setValue('小林')
  await email.setValue('a@b')
  await submit()
  expect(document.activeElement).toBe(email.element)
  await email.trigger('blur')
  await name.setValue('小张')
  expect(wrapper.get('[role="alert"]').text()).toBe('地址不可用')
  await email.setValue('b@c')
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
})

it('请求中锁定，网络异常和不完整回执不联动，同内容重试复用键，冲突后换键', async () => {
  let reject!: (error: Error) => void
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockImplementationOnce(() => new Promise<Response>((_, fail) => { reject = fail }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ code: 'idempotency_conflict', message: '冲突' }, { status: 409 }))
    .mockResolvedValueOnce(receipt())
  const { wrapper, name, submit } = setup(true)
  await name.setValue('  林 ')
  await submit()
  await submit()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(name.element.readOnly).toBe(true)
  expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
  reject(Error('offline'))
  await flushPromises()
  expect(document.activeElement).toBe(wrapper.get('[role="alert"]').element)
  expect(name.element.value).toBe('  林 ')
  await submit()
  expect(wrapper.get('[role="alert"]').text()).toContain('重试')
  await submit()
  expect(wrapper.emitted('success')).toBeUndefined()
  await submit()
  const keys = fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(keys[0]).toBeTruthy()
  expect(new Set(keys.slice(0, 3)).size).toBe(1)
  expect(keys[3]).not.toBe(keys[0])
  expect(wrapper.emitted('success')).toHaveLength(1)
})

it('本人记录会话失败后不提交，重试先建会话再提交', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ message: '请启用 Cookie 后重新提交。' }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(receipt())
  const { wrapper, name, submit } = setup(true, true)
  await name.setValue('申请人')
  await submit()
  expect(wrapper.get('[role="alert"]').text()).toContain('Cookie')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(wrapper.emitted('success')).toBeUndefined()
  await submit()
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/api/forms/session', '/api/forms/session', '/api/forms'])
  expect(wrapper.emitted('success')).toHaveLength(1)
})

it('表单更换时中止请求，旧回执不能让新表单成功', async () => {
  let resolve!: (response: Response) => void
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockImplementationOnce(() => new Promise<Response>((done) => { resolve = done }))
  const { wrapper, name, submit } = setup(true)
  await name.setValue('旧值')
  await submit()
  await wrapper.setProps({ formId: 'other' })
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
  resolve(receipt())
  await flushPromises()
  expect(wrapper.emitted('success')).toBeUndefined()
  expect(wrapper.get('input').element.value).toBe('')
  expect(wrapper.get('form').attributes('aria-busy')).toBe('false')
})

it('字段规则跟随配置撤销，控制字符与超长草稿不进入编辑历史', async () => {
  const wrapper = mount(FormEditor, { props: { config } })
  const input = wrapper.get<HTMLInputElement>('[aria-label="字段 1 标签"]')
  for (const bad of ['姓\t名', '字'.repeat(41)]) {
    await input.setValue(bad)
    expect(input.attributes('aria-invalid')).toBe('true')
    await input.trigger('blur')
    expect(input.element.value).toBe('姓名')
  }
  expect(wrapper.emitted('change')).toBeUndefined()
  await wrapper.get('input[type="radio"][value="email"]').setValue(true)
  const changes = wrapper.emitted<[FormConfig]>('change')!
  expect(changes).toHaveLength(1)
  await wrapper.setProps({ config: changes[0][0] })
  expect(wrapper.get('.form-editor-field').text()).toContain('单个邮箱 · 最多 254 字')
  await wrapper.setProps({ config })
  expect(wrapper.get('.form-editor-field').text()).toContain('单行 · 最多 500 字')
})
