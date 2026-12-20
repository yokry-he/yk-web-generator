// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import AppearanceNumber from './AppearanceNumber.vue'
import GradientLayers from './GradientLayers.vue'
import InspectorColor from './InspectorColor.vue'
import type { NodeStyle } from './model'

enableAutoUnmount(afterEach)

describe('附加色标面板', () => {
  it('断点只保存色标数组，增删后恢复焦点，清空与恢复继承不同', async () => {
    const base = { gradientEnd: '#ffffff', gradientStops: [{ position: 50, color: '#00ffff' }] }
    const wrapper = mount(GradientLayers, {
      attachTo: document.body,
      props: { values: base, start: '#000000', local: { padding: 8 }, inherited: true },
    })
    const button = (name: string) => wrapper.get('[aria-label="' + name + '"]')
    async function apply() {
      const [local, key] = wrapper.emitted<[NodeStyle, string?]>('change')!.at(-1)!
      await wrapper.setProps({ local, values: { ...base, ...local } })
      return { local, key }
    }
    wrapper.getComponent(InspectorColor).vm.$emit('change', '#aacc33')
    expect((await apply()).key).toBe('gradientStops:0:color')
    wrapper.getComponent(AppearanceNumber).vm.$emit('change', 60)
    expect(await apply()).toEqual({
      local: { padding: 8, gradientStops: [{ position: 60, color: '#aacc33' }] }, key: 'gradientStops:0:position',
    })
    await button('添加色标').trigger('click')
    expect((await apply()).local.gradientStops).toHaveLength(2)
    await nextTick()
    expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true')
    await button('删除色标').trigger('click')
    await apply()
    await button('删除色标').trigger('click')
    expect((await apply()).local).toEqual({ padding: 8, gradientStops: [] })
    await button('恢复继承：附加色标').trigger('click')
    expect((await apply()).local).toEqual({ padding: 8 })
    expect(wrapper.getComponent(InspectorColor).props('value')).toBe('#00ffff')
    expect(base.gradientStops[0].position).toBe(50)
  })
})
