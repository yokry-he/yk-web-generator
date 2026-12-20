// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import FormBlock from './FormBlock.vue'
import FormEditor from './FormEditor.vue'
import type { FormConfig } from './model'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

function sample(): FormConfig {
  return {
    fields: [
      { id: '__proto__', label: '姓名', kind: 'text', required: true },
      { id: 'a b', label: '联系邮箱', kind: 'email', required: false },
      { id: 'constructor', label: '留言', kind: 'textarea', required: true },
    ],
    submit: '发送留言',
    success: '谢谢你的留言！',
  }
}

function preview(config = sample()) {
  return mount(FormBlock, { attachTo: document.body, props: { config, preview: true } })
}

describe('表单样例', () => {
  it('启用本人查询时在内存中预演审核，退出预览即销毁，不产生网络请求', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    const wrapper = preview({ ...sample(), records: { name: '到店申请', access: 'owner', workflow: 'review' } })
    await wrapper.get('input').setValue('小林')
    await wrapper.get('textarea').setValue('预约')
    await wrapper.get('form').trigger('submit')
    await wrapper.get('.records-action').trigger('click')
    expect(wrapper.get('.records-row').text()).toContain('待审核')
    expect(wrapper.get('.records-row').text()).toContain('小林')
    await wrapper.get('.records-simulate button').trigger('click')
    expect(wrapper.get('.records-row').text()).toContain('已通过')
    await wrapper.setProps({ preview: false })
    expect(wrapper.find('.records-row').exists()).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('真实控件关联标签，空白必填项和非空错误邮箱阻止提交，焦点跟随首个错误', async () => {
    const wrapper = preview()
    const form = wrapper.get('form')
    const name = form.get('input')
    const email = form.get<HTMLInputElement>('input[type="email"]')
    const message = form.get('textarea')
    const controls = [name, email, message]
    expect(form.findAll('label').map((label) => label.attributes('for'))).toEqual(
      controls.map((control) => control.attributes('id')),
    )
    expect(form.attributes('autocomplete')).toBe('off')
    expect(form.get('button[type="submit"]').text()).toBe('发送留言')
    await name.setValue('　 ')
    await email.setValue('wrong@')
    await message.setValue(' \n')
    await form.trigger('submit')
    expect(document.activeElement).toBe(name.element)
    for (const control of controls) {
      expect(control.attributes('aria-invalid')).toBe('true')
      const errorId = control.attributes('aria-describedby')
      expect(errorId && document.getElementById(errorId)?.role).toBe('alert')
    }
    await name.setValue('小林')
    expect(name.attributes('aria-invalid')).toBe('false')
    await form.trigger('submit')
    expect(document.activeElement).toBe(email.element)
    expect(email.element.value).toBe('wrong@')
    await email.setValue('lin+demo@example.com')
    await form.trigger('submit')
    expect(document.activeElement).toBe(message.element)
    expect(form.findAll('[role="alert"]')).toHaveLength(1)
  })

  it('允许空的选填邮箱，仅在内存中展示成功文案，再次填写从空表开始', async () => {
    const config = sample()
    const wrapper = preview(config)
    const request = vi.spyOn(globalThis, 'fetch')
    const send = vi.spyOn(XMLHttpRequest.prototype, 'send')
    await wrapper.get('input').setValue('小林')
    await wrapper.get('textarea').setValue('第一行\n第二行')
    const submit = new Event('submit', { bubbles: true, cancelable: true })
    wrapper.get('form').element.dispatchEvent(submit)
    await nextTick()
    await nextTick()
    expect(submit.defaultPrevented).toBe(true)
    expect(request).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(config).toEqual(sample())
    expect(wrapper.text()).toContain('样例模式')
    expect(wrapper.text()).toContain('不会发送')
    expect(wrapper.get('[role="status"]').text()).toBe(config.success)
    expect(document.activeElement).toBe(wrapper.get('[role="status"]').element)
    expect(wrapper.find('form').exists()).toBe(false)
    await wrapper.get('button').trigger('click')
    expect(wrapper.get('input').element.value).toBe('')
    expect(wrapper.get('textarea').element.value).toBe('')
    expect(document.activeElement).toBe(wrapper.get('input').element)
  })

  it('同页实例互不干扰，退出预览清空输入、错误和成功状态，编辑态提交无效', async () => {
    const config = sample()
    const a = preview(config)
    const b = preview(config)
    expect(a.get('input').attributes('id')).not.toBe(b.get('input').attributes('id'))
    await a.get('input').setValue('小林')
    await a.get('form').trigger('submit')
    expect(a.find('[role="alert"]').exists()).toBe(true)
    expect(b.get('input').element.value).toBe('')
    expect(b.find('[role="alert"]').exists()).toBe(false)
    await a.setProps({ preview: false })
    expect(a.get('input').element.value).toBe('')
    expect(a.find('[role="alert"]').exists()).toBe(false)
    await a.get('form').trigger('submit')
    expect(a.find('[role="alert"]').exists()).toBe(false)
    await a.setProps({ preview: true })
    expect(a.get('input').element.value).toBe('')
    await a.get('input').setValue('小林')
    await a.get('textarea').setValue('测试')
    await a.get('form').trigger('submit')
    expect(a.find('[role="status"]').exists()).toBe(true)
    await a.setProps({ preview: false })
    await a.setProps({ preview: true })
    expect(a.get('textarea').element.value).toBe('')
    expect(a.find('[role="status"]').exists()).toBe(false)
  })
})

function editor(config = sample()) {
  const wrapper = mount(FormEditor, { attachTo: document.body, props: { config } })
  const changes = () => wrapper.emitted<[FormConfig]>('change')?.map(([next]) => next) ?? []
  const button = (label: string) => wrapper.get<HTMLButtonElement>(`button[aria-label="${label}"]`)
  const add = () => wrapper.findAll('button').find((item) => item.text() === '添加字段')!
  return { wrapper, changes, button, add }
}

describe('表单属性编辑', () => {
  it('绑定默认为店员私有，撤销绑定恢复普通表单', async () => {
    const { wrapper, changes } = editor()
    const toggle = wrapper.get('[aria-label="绑定业务记录"]')
    await toggle.trigger('click')
    expect(changes()[0].records).toEqual({ name: '表单记录', access: 'staff', workflow: 'receipt' })
    await wrapper.setProps({ config: changes()[0] })
    const name = wrapper.get('[aria-label="记录集名称"]')
    await name.setValue('到店申请')
    await name.trigger('blur')
    expect(changes()[1].records?.name).toBe('到店申请')
    await toggle.trigger('click')
    expect(changes()[2]).toEqual(sample())
  })
  it.each([
    ['字段 1 标签', 40],
    ['提交按钮', 20],
    ['成功提示', 200],
  ] as const)('%s 按码点限制为 %i，空白和超限不会进入历史', async (label, limit) => {
    const original = sample()
    const { wrapper, changes } = editor(original)
    const input = wrapper.get<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)
    const initial = input.element.value
    const valid = '𠮷'.repeat(limit)
    await input.setValue('')
    await input.setValue(' 　')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[role="alert"]').attributes('id')).toBe(input.attributes('aria-describedby'))
    await input.trigger('blur')
    expect(input.element.value).toBe(initial)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await input.setValue(valid + '字')
    await input.trigger('blur')
    expect(changes()).toEqual([])
    await input.setValue('新文案')
    await input.setValue(valid)
    expect(changes()).toEqual([])
    await input.trigger('blur')
    const expected = sample()
    if (limit === 40) expected.fields[0].label = valid
    else if (limit === 20) expected.submit = valid
    else expected.success = valid
    expect(changes()).toEqual([expected])
    expect(original).toEqual(sample())
  })

  it('回车和保存各提交一次，组合输入和 Escape 不提交，撤销重做覆盖未完成草稿', async () => {
    const original = sample()
    const { wrapper, changes } = editor(original)
    const label = wrapper.get<HTMLInputElement>('[aria-label="字段 1 标签"]')
    await label.setValue('名字')
    await label.trigger('keydown', { key: 'Enter', isComposing: true })
    await label.trigger('keydown', { key: 'Escape' })
    expect(label.element.value).toBe('姓名')
    expect(changes()).toEqual([])
    await label.setValue('称呼')
    await label.trigger('keydown', { key: 'Enter' })
    const next = changes()[0]
    expect(next.fields[0].label).toBe('称呼')
    await wrapper.setProps({ config: next })
    await label.setValue('')
    await wrapper.setProps({ config: original })
    expect(label.element.value).toBe('姓名')
    await label.trigger('blur')
    await wrapper.setProps({ config: next })
    expect(label.element.value).toBe('称呼')
    const success = wrapper.get('textarea')
    await success.setValue('收到\n谢谢')
    await success.trigger('keydown', { key: 'Enter' })
    expect(changes()).toHaveLength(1)
    await success.trigger('keydown', { key: 's', metaKey: true })
    await success.trigger('blur')
    expect(changes()).toHaveLength(2)
    expect(changes()[1].success).toBe('收到\n谢谢')
  })

  it('修改类型、必填和顺序时保持字段身份，不能越界移动或原地修改配置', async () => {
    const config = sample()
    const { wrapper, changes, button } = editor(config)
    expect(button('上移字段 1').element.disabled).toBe(true)
    expect(button('下移字段 3').element.disabled).toBe(true)
    const kind = wrapper.get<HTMLInputElement>('input[type="radio"][value="textarea"]')
    const group = kind.element.name
    await kind.setValue(true)
    await wrapper.setProps({ config: changes()[0] })
    await wrapper.get('[role="checkbox"]').trigger('click')
    await wrapper.setProps({ config: changes()[1] })
    await button('下移字段 1').trigger('click')
    const moved = changes()[2]
    expect(moved.fields).toEqual([
      config.fields[1],
      { ...config.fields[0], kind: 'textarea', required: false },
      config.fields[2],
    ])
    await wrapper.setProps({ config: moved })
    const selected = wrapper
      .findAll<HTMLInputElement>('input[type="radio"]')
      .filter((radio) => radio.element.checked)
    expect(selected.map((radio) => radio.element.value)).toEqual(['email', 'textarea', 'textarea'])
    expect(selected[1].element.name).toBe(group)
    await button('上移字段 2').trigger('click')
    expect(changes()[3]).toEqual(changes()[1])
    expect(config).toEqual(sample())
  })

  it('仅允许 1 至 8 个字段，删除可取消，新字段 ID 唯一', async () => {
    const config = sample()
    config.fields.pop()
    const { wrapper, changes, button, add } = editor(config)
    await button('删除字段 1').trigger('click')
    await wrapper.get('.form-editor-confirm').trigger('keydown', { key: 'Escape' })
    expect(changes()).toEqual([])
    await button('删除字段 1').trigger('click')
    await wrapper
      .findAll('button')
      .find((item) => item.text() === '确认删除')!
      .trigger('click')
    expect(changes()[0].fields).toEqual([config.fields[1]])
    await wrapper.setProps({ config: changes()[0] })
    expect(button('删除字段 1').element.disabled).toBe(true)
    for (let i = 1; i < 8; ++i) {
      await add().trigger('click')
      const next = changes()[i]
      expect(next.fields[i]).toMatchObject({ kind: 'text', required: false })
      expect(next.fields[i].label.trim()).not.toBe('')
      expect(next.fields[i].id.trim()).not.toBe('')
      await wrapper.setProps({ config: next })
    }
    expect(new Set(changes()[7].fields.map((field) => field.id)).size).toBe(8)
    expect(add().element.disabled).toBe(true)
    expect(config.fields).toHaveLength(2)
  })
})
