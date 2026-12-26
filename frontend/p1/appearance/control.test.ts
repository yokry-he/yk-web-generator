// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import ChoiceCards from '../ui/ChoiceCards.vue'
import SegmentedControl from '../ui/SegmentedControl.vue'

const options = [
  { value: 'first', label: '项目' },
  { value: 'second', label: '资源' },
]
afterEach(() => {
  document.body.replaceChildren()
})

for (const component of [ChoiceCards, SegmentedControl]) {
  it('单选控件仅有一个 Tab 停靠点，方向键循环选择并聚焦，鼠标可回选', async () => {
    const current = ref('first')
    const wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(component, {
            label: '类型',
            options,
            modelValue: current.value,
            'onUpdate:modelValue': (v: string) => {
              current.value = v
            },
          }),
      }),
      { attachTo: document.body },
    )
    try {
      const [first, second] = wrapper.findAll('[role="radio"]')
      expect(first.attributes('tabindex')).toBe('0')
      expect(second.attributes('tabindex')).toBe('-1')
      await first.trigger('keydown', { key: 'ArrowLeft' })
      expect(current.value).toBe('second')
      expect(second.attributes('aria-checked')).toBe('true')
      expect(document.activeElement).toBe(second.element)
      await second.trigger('keydown', { key: 'Home' })
      expect(current.value).toBe('first')
      expect(first.attributes('tabindex')).toBe('0')
      await second.trigger('click')
      expect(current.value).toBe('second')
    } finally {
      wrapper.unmount()
    }
  })
}
