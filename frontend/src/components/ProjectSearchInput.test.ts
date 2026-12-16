// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { NInput } from 'naive-ui'
import { expect, it } from 'vitest'
import ProjectSearchInput from './ProjectSearchInput.vue'

it('labels the native input, associates its scope note, and emits typing and clear actions', async () => {
  const wrapper = mount(ProjectSearchInput, {
    attachTo: document.body,
    props: { modelValue: '', label: '搜索站点', hint: '仅搜索已加载的站点' },
  })
  try {
    const input = wrapper.get('input')
    expect(input.attributes('aria-label')).toBe('搜索站点')
    expect(document.getElementById(input.attributes('aria-describedby')!)?.textContent).toBe('仅搜索已加载的站点')
    expect(wrapper.getComponent(NInput).props('clearable')).toBe(true)
    await input.setValue('作品')
    expect(wrapper.emitted('update:modelValue')).toEqual([['作品']])
    await wrapper.setProps({ modelValue: '作品', hint: '' })
    expect(input.attributes('aria-describedby')).toBeUndefined()
    input.element.focus()
    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([''])
  } finally {
    wrapper.unmount()
  }
})
