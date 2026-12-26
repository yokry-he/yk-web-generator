// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NCheckbox, NRadioGroup, NSelect } from 'naive-ui'
import { nextTick, ref } from 'vue'
import { afterEach, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import { makeInstance, resolveInstance } from './instances'
import type { Command, DesignDoc, DesignNode, NodePatch } from './model'
import { systemEditorKey } from './systemEditor'
import ComponentImpact from './ComponentImpact.vue'
import ComponentProperties from './ComponentProperties.vue'
import VariantPanel from './VariantPanel.vue'
import VariantSwitch from './VariantSwitch.vue'

enableAutoUnmount(afterEach)
afterEach(() => document.body.replaceChildren())

function fixture() {
  const box = { ...makeNode('section'), hidden: true }
  const source: DesignNode = {
    ...makeNode('section'), reusable: true, children: [box],
    componentProps: [{ id: 'show', targetId: box.id, name: '介绍', kind: 'visible' }],
    variants: [
      { id: 'light', name: '浅色', style: { radius: 2 } },
      { id: 'dark', name: '深色', style: { radius: 12, background: '#101010' } },
    ],
  }
  const node: DesignNode = {
    ...makeInstance(source), variantId: 'light', style: { radius: 0, padding: 16, background: '#234567' },
    tablet: { radius: 8 }, mobile: { radius: 4, opacity: 50 },
    tokenRefs: [{ field: 'background', tokenId: 'brand' }], propValues: [{ id: 'show', value: false }],
  }
  const owner = { ...makeNode('section'), name: '卡片', reusable: true, allowNested: true, children: [node] }
  const doc: DesignDoc = {
    schemaVersion: 2,
    styleTokens: [{ id: 'brand', name: '品牌', kind: 'color', value: '#112233' }],
    pages: [
      { id: 'main', name: '首页', nodes: [source, owner] },
      { id: 'more', name: '详情', nodes: [makeInstance(owner), makeInstance(source)] },
    ],
  }
  return { doc, source, owner, node }
}

function button(label: string) {
  return Array.from(document.querySelectorAll('button')).find(el => el.textContent?.trim() === label)!
}

it('变体排序保留选择、引用和样式，支持单步撤销，锁定时禁用', async () => {
  const { doc, source } = fixture()
  const history = createHistory(doc)
  const view = mount(VariantPanel, { props: { doc, node: source, locked: false } })
  await view.get('[aria-label="下移变体"]').trigger('click')
  const patch = view.emitted<[NodePatch]>('patch')![0][0]
  history.dispatch('main', { type: 'patch', id: source.id, patch })
  const next = history.doc.pages[0].nodes[0]
  expect(next.variants).toEqual(source.variants!.slice().reverse())
  await view.setProps({ doc: history.doc, node: next, locked: true })
  expect(view.getComponent(NSelect).props('value')).toBe('light')
  expect(view.get<HTMLButtonElement>('[aria-label="上移变体"]').element.disabled).toBe(true)
  history.undo()
  expect(history.doc).toBe(doc)
})

it('预览不写入，切换目标清空勾选，保留令牌、底值、未选断点和 false，切换与还原一次撤销', async () => {
  const { doc, source, node } = fixture()
  const history = createHistory(doc)
  const view = mount(VariantSwitch, {
    attachTo: document.body, props: { doc, source, node, locked: false },
    global: { stubs: { InstanceOverridesPreview: true } },
  })
  await flushPromises()
  expect(button('应用切换').disabled).toBe(true)
  const choose = async (id: string) => {
    view.getComponent(NRadioGroup).vm.$emit('update:value', id)
    await nextTick()
  }
  const check = async (text: string) => {
    view.findAllComponents(NCheckbox).find(box => box.text().includes(text))!.vm.$emit('update:checked', true)
    await nextTick()
  }
  await check('全部冲突')
  await choose('dark')
  expect(document.body.textContent).toContain('保留全部局部覆盖')
  expect(document.body.textContent).toContain('保留令牌绑定：背景色')
  await check('通用 · 圆角')
  await check('手机 · 圆角')
  expect(document.body.textContent).toContain('12px')
  expect(view.emitted('apply')).toBeUndefined()
  button('应用切换').click()
  const patch = view.emitted<[NodePatch]>('apply')![0][0]
  expect(patch).toEqual({
    variantId: 'dark', style: { padding: 16, background: '#234567' }, mobile: { opacity: 50 },
  })
  history.dispatch('main', { type: 'patch', id: node.id, patch })
  const changed = history.doc.pages[0].nodes[1].children[0]
  expect(changed).toEqual({ ...node, ...patch })
  expect(resolveInstance(changed, source).style.radius).toBe(12)
  history.undo()
  expect(history.doc).toBe(doc)
  history.redo()
  expect(history.doc.pages[0].nodes[1].children[0]).toEqual(changed)
})

it.each(['取消', '锁定', '替换文档'] as const)('预览切换后%s，旧的还原选择不能提交', async reason => {
  const { doc, source, node } = fixture()
  const view = mount(VariantSwitch, {
    attachTo: document.body, props: { doc, source, node, locked: false },
    global: { stubs: { InstanceOverridesPreview: true } },
  })
  await flushPromises()
  const group = view.getComponent(NRadioGroup)
  group.vm.$emit('update:value', 'unknown')
  await nextTick()
  expect(button('应用切换').disabled).toBe(true)
  group.vm.$emit('update:value', '')
  await nextTick()
  view.getComponent(NCheckbox).vm.$emit('update:checked', true)
  await nextTick()
  const apply = button('应用切换')
  expect(apply.disabled).toBe(false)
  if (reason === '取消') button('取消').click()
  else if (reason === '锁定') await view.setProps({ locked: true })
  else await view.setProps({ doc: { ...doc } })
  apply.click()
  expect(view.emitted('apply')).toBeUndefined()
})

it('按变体过滤跨页间接引用，能定位真实外层源，未选择此变体的分支不出现', async () => {
  const { doc, source, owner } = fixture()
  const view = mount(ComponentImpact, { props: { doc, id: source.id, canLocate: true } })
  const select = view.getComponent(NSelect)
  select.vm.$emit('update:value', 'dark')
  await nextTick()
  expect(view.findAll('.impact-row')).toHaveLength(0)
  select.vm.$emit('update:value', 'light')
  await nextTick()
  expect(view.findAll('.impact-row')).toHaveLength(2)
  await view.get('input[aria-label="搜索引用实例"]').setValue('详情')
  expect(view.findAll('.impact-row')).toHaveLength(1)
  await view.get('[aria-label="定位引用源：卡片"]').trigger('click')
  expect(view.emitted('locate')).toEqual([['main', owner.id]])
})

it('固定隐藏值后源变化不会联动，重置后重新继承，锁定时不能固定', async () => {
  const { doc, source, node } = fixture()
  node.propValues = []
  const history = createHistory(doc)
  const execute = (command: Command) => { history.dispatch('main', command); return true }
  const view = mount(ComponentProperties, {
    props: { source, node, instances: [], locked: false },
    global: { provide: { [systemEditorKey]: { execute, locked: ref(false), selected: ref([]) } } },
  })
  await view.get('[aria-label="固定当前源值：介绍"]').trigger('click')
  const instance = () => history.doc.pages[0].nodes[1].children[0]
  expect(instance().propValues).toEqual([{ id: 'show', value: false }])
  execute({ type: 'patch', id: source.children[0].id, patch: { hidden: false } })
  const next = history.doc.pages[0].nodes[0]
  expect(resolveInstance(instance(), next).children[0].hidden).toBe(true)
  await view.setProps({ source: next, node: instance() })
  await view.get('[aria-label="重置属性：介绍"]').trigger('click')
  expect(resolveInstance(instance(), next).children[0].hidden).toBe(false)
  await view.setProps({ node: instance(), locked: true })
  expect(view.get<HTMLButtonElement>('[aria-label="固定当前源值：介绍"]').element.disabled).toBe(true)
})
