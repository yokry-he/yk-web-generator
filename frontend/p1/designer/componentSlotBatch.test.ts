// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { NCheckbox, NRadioGroup } from 'naive-ui'
import { nextTick } from 'vue'
import { expect, it } from 'vitest'
import ComponentSlotBatch from './ComponentSlotBatch.vue'
import { makeNode } from './engine'
import { makeInstance } from './instances'
import type { DesignNode, NodePatch } from './model'

function fixture() {
  const headline = { ...makeNode('heading'), text: '主标题' }
  const block = { ...makeNode('section'), hidden: true }
  const locked = { ...makeNode('section'), locked: true, children: [makeNode('text')] }
  const extra = makeNode('text')
  const source: DesignNode = {
    ...makeNode('section'), reusable: true, children: [headline, block, locked, extra],
    componentProps: [
      { id: 'title', targetId: headline.id, name: '标题', kind: 'text' },
      { id: 'show', targetId: block.id, name: '操作区', kind: 'visible' },
      { id: 'locked', targetId: locked.children[0].id, name: '锁定区', kind: 'text' },
    ],
  }
  return { source, headline, extra }
}

it('批量固定跳过锁定父级，保留 false，提交前锁定即清空勾选', async () => {
  const { source } = fixture()
  const view = mount(ComponentSlotBatch, { props: { source, values: [] } })
  await view.get('button').trigger('click')
  expect(view.text()).toContain('全选可用插槽（2）')
  await view.getComponent(NCheckbox).trigger('click')
  await view.setProps({ locked: true })
  expect(view.text()).toContain('固定源值（0）')
  await view.setProps({ locked: false })
  await view.getComponent(NCheckbox).trigger('click')
  await view.findAll('button').at(-1)!.trigger('click')
  expect(view.emitted('change')).toEqual([[{ propValues: [{ id: 'title', value: '主标题' }, { id: 'show', value: false }] }]])
})

it('仅对选中的旧文案恢复跟随，不清空其它文案、显隐覆盖或未开放属性', async () => {
  const { source, headline, extra } = fixture()
  const instance = { ...makeInstance(source), propValues: [{ id: 'show', value: false }],
    textOverrides: [{ id: headline.id, text: '旧文案' }, { id: extra.id, text: '保留' }] }
  const view = mount(ComponentSlotBatch, { props: { source, values: instance.propValues, instance } })
  await view.get('button').trigger('click')
  expect(view.text()).toContain('全选可用插槽（0）')
  view.getComponent(NRadioGroup).vm.$emit('update:value', true)
  await nextTick()
  expect(view.text()).toContain('全选可用插槽（2）')
  await view.findAllComponents(NCheckbox)[1].trigger('click')
  await view.findAll('button').at(-1)!.trigger('click')
  expect(view.emitted<[NodePatch]>('change')?.[0][0]).toEqual({
    propValues: instance.propValues, textOverrides: [instance.textOverrides[1]],
  })
  expect(instance.textOverrides).toHaveLength(2)
})
