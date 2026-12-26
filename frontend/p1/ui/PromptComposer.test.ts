// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import PromptComposer from './PromptComposer.vue'

it('创作输入框保留换行及输入法行为，组合键与表单共用提交规则', async () => {
  const wrapper = mount(PromptComposer, {
    props: { modelValue: '  课程\n预约 ', placeholder: '需求', submitLabel: '创建', maxLength: 600 },
  })
  try {
    const field = wrapper.get('textarea')
    await field.trigger('keydown', { key: 'Enter' })
    await field.trigger('keydown', { key: 'Enter', metaKey: true, isComposing: true })
    await field.trigger('keydown', { key: 'Enter', ctrlKey: true, repeat: true })
    expect(wrapper.emitted('submit')).toBeUndefined()
    await field.trigger('keydown', { key: 'Enter', metaKey: true })
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('submit')).toEqual([['课程\n预约'], ['课程\n预约']])
    await wrapper.setProps({ loading: true })
    await wrapper.get('form').trigger('submit')
    await wrapper.setProps({ loading: false, disabled: true })
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('submit')).toHaveLength(2)
  } finally {
    wrapper.unmount()
  }
})
