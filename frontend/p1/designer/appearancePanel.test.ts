// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NInputNumber, NSelect } from 'naive-ui'
import { afterEach, describe, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import InspectorPanel from './InspectorPanel.vue'
import { makeInstance } from './instances'
import type { DesignNode, Device, NodePatch } from './model'

enableAutoUnmount(afterEach)

function inspect(node: DesignNode, device: Device, source?: DesignNode) {
  const page = { id: 'p', name: '首页', nodes: source ? [node, source] : [node] }
  const history = createHistory({ schemaVersion: 2, pages: [page] })
  const wrapper = mount(InspectorPanel, {
    attachTo: document.body,
    props: { node, source, device, page, pages: [page], assets: {}, variables: [] },
  })
  const control = (label: string) => wrapper.get('[aria-label="' + label + '"]')
  const number = (label: string) => wrapper.findAllComponents(NInputNumber)
    .find((item) => item.props('inputProps')?.['aria-label'] === label)!
  const select = (label: string) => wrapper.findAllComponents(NSelect)
    .find((item) => item.vm.$attrs['aria-label'] === label)!
  let applied = 0
  async function apply() {
    const events = wrapper.emitted<[NodePatch, string?]>('patch')!
    expect(events).toHaveLength(++applied)
    const [patch, key] = events[applied - 1]
    history.dispatch('p', { type: 'patch', id: node.id, patch }, key)
    await wrapper.setProps({ node: history.doc.pages[0].nodes[0] })
    return patch
  }
  return { wrapper, control, number, select, history, apply }
}

describe('高级外观属性栏', () => {
  it('实例的四角和滤镜只覆盖本端，恢复单项不改外观组内的其它值', async () => {
    const source = { ...makeNode('button'), reusable: true, style: { radius: 8, radiusTopLeft: 16 } }
    const node = { ...makeInstance(source), mobile: { padding: 9 } }
    const { control, number, apply, wrapper } = inspect(node, 'mobile', source)
    await control('独立圆角').trigger('click')
    expect(number('左上圆角').props('value')).toBe(16)
    expect(number('左下圆角').props('value')).toBe(8)
    number('左上圆角').vm.$emit('update:value', 0)
    expect(await apply()).toEqual({ mobile: { padding: 9, radiusTopLeft: 0 } })
    await control('图层滤镜').trigger('click')
    number('亮度').vm.$emit('update:value', 255)
    expect(await apply()).toEqual({ mobile: { padding: 9, radiusTopLeft: 0, brightness: 200 } })
    await control('恢复继承：左上圆角').trigger('click')
    expect(await apply()).toEqual({ mobile: { padding: 9, brightness: 200 } })
    expect(document.activeElement).toBe(control('左上圆角').element.closest('[role="group"]'))
    await wrapper.setProps({ device: 'tablet' })
    expect(number('亮度').props('value')).toBe(100)
    expect(source.style.radiusTopLeft).toBe(16)
  })

  it('设置径向渐变、蒙版、混合与文字，不把未启用的控件写进补丁', async () => {
    const node = { ...makeNode('heading'), style: { gradientEnd: '#112233', gradientMiddle: '#00ffcc' } }
    const { control, select, number, apply, wrapper } = inspect(node, 'tablet')
    await control('渐变细节').trigger('click')
    select('渐变类型').vm.$emit('update:value', 'radial')
    expect(await apply()).toEqual({ tablet: { gradientType: 'radial' } })
    expect(wrapper.find('input[aria-label="渐变角度"]').exists()).toBe(false)
    expect(number('渐变中心 X').props('value')).toBe(50)
    await control('关闭中间色').trigger('click')
    expect((await apply()).tablet).toEqual({ gradientType: 'radial', gradientMiddle: '' })
    await control('蒙版与混合').trigger('click')
    select('蒙版').vm.$emit('update:value', 'linear')
    expect((await apply()).tablet?.mask).toBe('linear')
    expect(number('蒙版角度').props('value')).toBe(180)
    select('混合模式').vm.$emit('update:value', 'screen')
    expect((await apply()).tablet?.blendMode).toBe('screen')
    await control('排版细节').trigger('click')
    select('文字装饰').vm.$emit('update:value', 'underline')
    expect((await apply()).tablet?.textDecoration).toBe('underline')
    select('文字装饰').vm.$emit('update:value', 'url(x)')
    expect(wrapper.emitted('patch')).toHaveLength(5)
  })

  it('多层阴影增删排序保留原件，不同层和参数各有撤销边界', async () => {
    const layer = { x: 1, y: 4, blur: 12, spread: 0, color: '#213245', opacity: 25, inset: true }
    const node = { ...makeNode('section'), style: { shadows: [layer] } }
    const { control, number, apply, history } = inspect(node, 'mobile')
    await control('多层阴影').trigger('click')
    await control('添加阴影').trigger('click')
    expect((await apply()).mobile?.shadows).toHaveLength(2)
    for (const n of [10, 12]) {
      number('阴影水平偏移').vm.$emit('update:value', n)
      expect((await apply()).mobile?.shadows?.[1].x).toBe(n)
    }
    number('阴影扩展半径').vm.$emit('update:value', -3)
    await apply()
    await control('上移阴影').trigger('click')
    const changed = (await apply()).mobile?.shadows
    expect(changed).toMatchObject([{ x: 12, spread: -3 }, layer])
    await control('删除阴影').trigger('click')
    expect((await apply()).mobile?.shadows).toEqual([layer])
    await control('删除阴影').trigger('click')
    expect((await apply()).mobile?.shadows).toEqual([])
    await control('恢复继承：多层阴影').trigger('click')
    expect(await apply()).toEqual({ mobile: {} })
    for (let i = 0; i < 5; i++) history.undo()
    expect(history.doc.pages[0].nodes[0].mobile?.shadows?.[1].x).toBe(12)
    history.undo()
    expect(history.doc.pages[0].nodes[0].mobile?.shadows?.[1].x).toBe(0)
    expect(node.style.shadows).toEqual([layer])
  })
})
