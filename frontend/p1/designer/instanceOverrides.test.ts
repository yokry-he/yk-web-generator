// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { createHistory } from './engine'
import { instanceOverrides, overrideCount } from './instanceOverrides'
import { planInstanceReset } from './instanceStateReset'
import { systemEditorKey } from './systemEditor'
import InstancePanel from './InstancePanel.vue'
import ReusablePanel from './ReusablePanel.vue'
import VariantPanel from './VariantPanel.vue'
import type { Command, DesignDoc, DesignNode } from './model'

enableAutoUnmount(afterEach)
afterEach(() => document.body.replaceChildren())

const source: DesignNode = {
  id: 'source', kind: 'section', text: '横幅', reusable: true,
  style: { fontSize: 18, radius: 4 }, tablet: { fontSize: 19, radius: 6 }, mobile: { radius: 2 },
  variants: [{ id: 'large', name: '大号', style: { fontSize: 24 } }],
  componentProps: [
    { id: 'visible', name: '更多', kind: 'visible', targetId: 'box' },
    { id: 'title', name: '标题', kind: 'text', targetId: 'a' },
  ],
  children: [
    { id: 'a', kind: 'heading', text: '原题', style: {}, children: [] },
    { id: 'b', kind: 'text', text: '原文', style: {}, children: [] },
    { id: 'box', kind: 'section', text: '详情', style: {}, children: [] },
  ],
}
const node: DesignNode = {
  id: 'copy', kind: 'instance', text: '', sourceId: source.id, variantId: 'large',
  children: [], style: { fontSize: 28, opacity: 0 }, tablet: { fontSize: 15, radius: 0 },
  mobile: { radius: 8, wrap: false, gradientEnd: '' },
  tokenRefs: [{ field: 'fontSize', tokenId: 'size' }],
  textOverrides: [{ id: 'a', text: '旧标题' }, { id: 'b', text: '旧文案' }],
  propValues: [{ id: 'visible', value: false }],
}
const doc: DesignDoc = {
  schemaVersion: 2,
  styleTokens: [{ id: 'size', name: '展示字号', kind: 'fontSize', value: 36 }],
  pages: [
    { id: 'home', name: '首页', nodes: [node] },
    { id: 'other', name: '组件页', nodes: [source] },
  ],
}

it('清单列出全部显式覆盖，含零值、关闭、空字符串和后来绑定命名属性的旧文案', () => {
  const rows = instanceOverrides(doc, source, node)
  expect(overrideCount(node)).toBe(12)
  expect(rows.length).toBe(overrideCount(node))
  const row = (key: string) => rows.find((item) => item.key === key)!
  expect(row('child:a')).toMatchObject({ label: '属性 · 标题（旧文案）', current: '旧标题', restored: '原题' })
  expect(row('child:a').reset()).toEqual({ textOverrides: [{ id: 'b', text: '旧文案' }] })
  expect(row('prop:visible')).toMatchObject({ current: '隐藏', restored: '显示' })
  expect(row('style:opacity').current).toBe('0%')
  expect(row('mobile:wrap').current).toBe('关闭')
  expect(row('mobile:gradientEnd').current).toBe('无')
  expect(row('token:fontSize').restored).toBe('28px')
  expect(row('style:fontSize').restored).toBe('24px')
  expect(row('tablet:fontSize').restored).toBe('展示字号 · 36px')
  expect(row('tablet:radius').restored).toBe('6px')
  expect(row('mobile:radius').restored).toBe('2px')
  expect(row('mobile:radius').reset()).toEqual({ mobile: { wrap: false, gradientEnd: '' } })
  for (const entry of rows) {
    const history = createHistory(doc)
    history.dispatch('home', { type: 'patch', id: node.id, patch: entry.reset() })
    const next = history.doc.pages[0].nodes[0]
    expect(instanceOverrides(history.doc, source, next).map((item) => item.key))
      .toEqual(rows.filter((item) => item !== entry).map((item) => item.key))
    expect(history.doc.pages[1].nodes[0]).toBe(source)
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
  }
})

it('合并还原按最终继承链审阅，不丢未选项；一次撤销与重做', () => {
  const keys = ['variant', 'child:a', 'child:b', 'style:fontSize', 'style:opacity', 'token:fontSize', 'tablet:fontSize']
  const plan = planInstanceReset(doc, source, node, keys)!
  expect(plan.patch).toEqual({ variantId: '', textOverrides: [], style: {}, tokenRefs: [], tablet: { radius: 0 } })
  const restored = (key: string) => plan.rows.find((row) => row.key === key)?.restored
  expect(restored('style:fontSize')).toBe('18px')
  expect(restored('token:fontSize')).toBe('18px')
  expect(restored('tablet:fontSize')).toBe('19px')
  const history = createHistory(doc)
  history.dispatch('home', { type: 'patch', id: node.id, patch: plan.patch })
  const next = history.doc.pages[0].nodes[0]
  expect(next.propValues).toEqual([{ id: 'visible', value: false }])
  expect(next.mobile).toBe(node.mobile)
  expect(overrideCount(next)).toBe(5)
  history.undo()
  expect(history.doc).toBe(doc)
  expect(history.canUndo).toBe(false)
  history.redo()
  expect(history.doc.pages[0].nodes[0]).toBe(next)
})

it('锁定、来源错位、重复或消失的覆盖不能部分还原', () => {
  for (const keys of [[], ['root'], ['variant', 'variant'], ['variant', 'prop:missing']]) {
    expect(planInstanceReset(doc, source, node, keys)).toBeUndefined()
  }
  expect(planInstanceReset(doc, source, { ...node, locked: true }, ['variant'])).toBeUndefined()
  expect(planInstanceReset(doc, { ...source, id: 'foreign' }, node, ['variant'])).toBeUndefined()
})

it('筛选隔离勾选，锁定和快照变化让批量确认失效', async () => {
  const execute = vi.fn(() => true)
  const locked = ref(false)
  const view = mount(InstancePanel, {
    props: { doc, node, locked: false }, attachTo: document.body,
    global: { provide: { [systemEditorKey]: { execute, locked, selected: ref([node]) } } },
  })
  const details = view.get<HTMLDetailsElement>('details')
  details.element.open = true
  await details.trigger('toggle')
  const query = view.get('input[aria-label="搜索覆盖差异"]')
  const selectAll = () => view.get('.diff-filter [role="checkbox"]').trigger('click')
  const prepare = async () => {
    await selectAll()
    await view.get('.diff-filter button[aria-haspopup="dialog"]').trigger('click')
    expect(document.body.textContent).toContain('还原 2 项，保留 10 项')
  }
  await selectAll()
  await query.setValue('不存在')
  expect(view.text()).toContain('无匹配覆盖')
  await query.setValue('旧')
  expect(view.text()).toContain('还原所选（0）')
  await prepare()
  locked.value = true
  await nextTick()
  expect(document.querySelector('.diff-review')).toBeNull()
  locked.value = false
  await nextTick()
  await prepare()
  await view.setProps({ doc: { ...doc } })
  expect(document.querySelector('.diff-review')).toBeNull()
  await query.setValue('')
  const filter = view.findAllComponents(NSelect).find((item) => item.attributes('aria-label') === '筛选覆盖类型')!
  filter.vm.$emit('update:value', 'prop')
  await nextTick()
  expect(view.findAll('.diff-row')).toHaveLength(1)
  await view.setProps({ node: { ...node, propValues: [] } })
  expect(filter.props('value')).toBe('')
  expect(view.findAll('.diff-row')).toHaveLength(11)
  expect(execute).not.toHaveBeenCalled()
})

it('旧稿默认无差异，根文案与属性按各自存储位置清除，不误删其他属性', () => {
  const root: DesignNode = {
    ...source.children[0], reusable: true, componentProps: [{ id: 'name', name: '主标题', kind: 'text', targetId: 'a' }],
  }
  const copy: DesignNode = { id: 'instance', kind: 'instance', sourceId: 'a', children: [], text: '', style: {} }
  expect(instanceOverrides({ ...doc, schemaVersion: 1 }, root, copy)).toEqual([])
  expect(instanceOverrides(doc, root, { ...copy, customText: '原题' })[0].reset()).toEqual({ customText: '' })
  const named = { ...node, textOverrides: [], propValues: [...node.propValues!, { id: 'title', value: '新标题' }] }
  const item = instanceOverrides(doc, source, named).find((r) => r.key === 'prop:title')!
  expect(item.restored).toBe('原题')
  expect(item.reset()).toEqual({ propValues: node.propValues })
})

it('锁定仅可定位源子层，解锁后还原只发一条 patch，变体面板指明局部优先项', async () => {
  const execute = vi.fn((_command: Command) => true)
  const props = { doc, node, locked: true }
  const view = mount(InstancePanel, {
    props, attachTo: document.body,
    global: { provide: { [systemEditorKey]: { execute, locked: ref(false), selected: ref([node]) } } },
  })
  const details = view.get<HTMLDetailsElement>('details')
  details.element.open = true
  await details.trigger('toggle')
  const reset = () => view.get<HTMLButtonElement>('[aria-label="还原：属性 · 更多"]')
  expect(reset().element.disabled).toBe(true)
  await view.get('[aria-label="定位源子层：属性 · 更多"]').trigger('click')
  expect(view.emitted('locate')).toEqual([['other', 'box']])
  expect(execute).not.toHaveBeenCalled()
  await view.setProps({ locked: false })
  await reset().trigger('click')
  expect(execute).toHaveBeenCalledExactlyOnceWith({ type: 'patch', id: 'copy', patch: { propValues: [] } })
  expect(mount(VariantPanel, { props }).text()).toContain('实例优先于变体：字号')
})

it('按页面、变体、文案及覆盖状态过滤，保留原实例序号和稳定定位 ID', async () => {
  const plain: DesignNode = { id: 'plain', kind: 'instance', sourceId: 'source', text: '', children: [], style: {} }
  const project = { ...doc, pages: [{ ...doc.pages[0], nodes: [plain, node] }, doc.pages[1]] }
  const view = mount(InstancePanel, { props: { node: source, doc: project, locked: false } })
  const query = view.get('input[aria-label="搜索关联实例"]')
  await query.setValue('不存在')
  expect(view.text()).toContain('没有匹配的实例')
  for (const term of ['大号', '旧文案', '首页']) {
    await query.setValue(term)
    expect(view.findAll('.instance-target')).toHaveLength(term === '首页' ? 2 : 1)
  }
  await view.get('[role="checkbox"]').trigger('click')
  await nextTick()
  expect(view.findAll('.instance-target')).toHaveLength(1)
  const link = view.get('.instance-target')
  expect(link.attributes('aria-label')).toContain('定位实例 2')
  await link.trigger('click')
  expect(view.emitted('locate')).toEqual([['home', 'copy']])
})

it('组件库锁定时也能定位预览来源，不会插入或改变任何实例', async () => {
  const onLocate = vi.fn()
  const view = mount(ReusablePanel, {
    props: { doc, node, assets: {}, locked: true, onLocate },
    global: { stubs: { LibraryPreview: true, teleport: true } },
  })
  await nextTick()
  await view.findAll('button').find((b) => b.text() === '定位源图层')!.trigger('click')
  expect(onLocate).toHaveBeenCalledWith('other', 'source')
  expect(view.emitted('apply')).toBeUndefined()
  expect(view.emitted('link')).toBeUndefined()
})
