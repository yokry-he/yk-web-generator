// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import InstancePanel from './InstancePanel.vue'
import ReusablePanel from './ReusablePanel.vue'
import type { DesignDoc, DesignNode } from './model'

// 面板只负责构造预览数据，画布内部的交互由画布测试覆盖。
vi.mock('./CanvasSurface.vue', () => ({
  default: { name: 'CanvasSurface', props: ['page'], render: () => null },
}))

enableAutoUnmount(afterEach)
afterEach(() => document.body.replaceChildren())

function layer(id: string, data: Partial<DesignNode> = {}): DesignNode {
  return { id, kind: 'text', text: '', children: [], style: {}, ...data }
}
const source = layer('banner', { name: '横幅', text: '欢迎光临', reusable: true })
const other = layer('second', { text: '另一组件', reusable: true })
const instance = layer('first', { kind: 'instance', name: '页首', sourceId: source.id })
const second = { ...instance, id: 'last', name: '页尾' }
const group = layer('group', { kind: 'section', children: [instance] })
const doc: DesignDoc = {
  schemaVersion: 2,
  pages: [
    { id: 'home', name: '首页', nodes: [group, other] },
    { id: 'work', name: '作品', nodes: [layer('box', { kind: 'section', children: [source, second] })] },
  ],
}

function button(label: string) {
  const el = Array.from(document.querySelectorAll('button')).find(
    (item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label,
  )
  if (!el) throw new Error('找不到按钮：' + label)
  return el
}

async function library(node: DesignNode, model = doc) {
  const view = mount(ReusablePanel, {
    attachTo: document.body,
    props: { node, doc: model, assets: {}, locked: false },
  })
  await nextTick()
  return view
}

it('组件库默认预览选中实例的来源，重复关联和独立复制分别传递源节点', async () => {
  const view = await library(instance)
  expect(view.getComponent(NSelect).props('value')).toBe(source.id)
  expect(view.getComponent({ name: 'CanvasSurface' }).props('page').nodes[0]).toMatchObject({
    id: source.id,
    hidden: false,
    style: { position: 'flow' },
  })
  expect(document.body.textContent).toContain('来源：作品')
  expect(document.body.textContent).toContain('2 个关联实例')
  expect(document.body.textContent).not.toContain('设为可复用组件')
  button('插入关联实例').click()
  button('插入关联实例').click()
  button('插入独立副本').click()
  expect(view.emitted('link')).toEqual([[source], [source]])
  expect(view.emitted('apply')).toEqual([[source]])
  await view.setProps({ locked: true })
  expect(button('插入独立副本').disabled).toBe(true)
  expect(button('插入关联实例').disabled).toBe(true)
})

it('切换预览不影响选中源的取消保护，最后一个引用移除后恢复可用', async () => {
  const view = await library(source)
  view.getComponent(NSelect).vm.$emit('update:value', other.id)
  await nextTick()
  expect(document.body.textContent).toContain('来源：首页')
  expect(button('取消复用').disabled).toBe(true)
  button('取消复用').click()
  expect(view.emitted('mark')).toBeUndefined()
  button('插入关联实例').click()
  expect(view.emitted('link')).toEqual([[other]])
  await view.setProps({ doc: { schemaVersion: 1, pages: [{ id: 'only', name: '单页', nodes: [source, other] }] } })
  expect(button('取消复用').disabled).toBe(false)
  button('取消复用').click()
  expect(view.emitted('mark')).toEqual([[false]])
})

it('实例和包含实例的容器不能标为源，普通图层仍可加入空组件库', async () => {
  const view = await library(group)
  expect(button('设为可复用组件').disabled).toBe(true)
  const invalid = { ...instance, reusable: true }
  const plain = layer('intro', { text: '简介' })
  await view.setProps({
    node: invalid,
    doc: { schemaVersion: 1, pages: [{ id: 'one', name: '页', nodes: [invalid, plain] }] },
  })
  expect(document.body.textContent).toContain('项目暂无可复用组件')
  expect(document.body.textContent).not.toContain('取消复用')
  await view.setProps({ node: plain })
  button('设为可复用组件').click()
  expect(view.emitted('mark')).toEqual([[true]])
})

function inspect(node: DesignNode, model = doc) {
  return mount(InstancePanel, { attachTo: document.body, props: { node, doc: model, locked: false } })
}

it('属性面板仅显示源和实例，双向定位使用所在页和图层 ID，锁定不限制定位', async () => {
  const view = inspect(group)
  expect(view.text()).toBe('')
  await view.setProps({ node: source, locked: true })
  expect(view.text()).toContain('横幅')
  expect(view.text()).toContain('首页')
  expect(view.text()).toContain('作品')
  const links = view.findAll('button[aria-label^="定位实例"]')
  expect(links).toHaveLength(2)
  await links[0].trigger('click')
  await links[1].trigger('click')
  await view.setProps({ node: instance })
  expect(view.text()).toContain('页首')
  expect(view.text()).toContain('作品')
  expect(view.text()).toContain('横幅')
  button('定位源组件').click()
  expect(view.emitted('locate')).toEqual([
    ['home', 'first'],
    ['work', 'last'],
    ['work', 'banner'],
  ])
  expect(button('解除关联').disabled).toBe(true)
  expect(view.get('textarea').element.disabled).toBe(true)
  await view.setProps({ locked: false })
  button('解除关联').click()
  expect(view.emitted('detach')).toEqual([[]])
})

it('实例根文案按码点限制 500 字，保留空格，重置发出空串，不改写源或实例', async () => {
  const view = inspect(instance)
  const text = '  ' + '𠮷'.repeat(498)
  const field = view.get('textarea[aria-label="实例根文案"]')
  expect(button('重置实例文案').disabled).toBe(true)
  await field.setValue(text)
  await view.setProps({ node: { ...instance, customText: text } })
  await field.setValue(text + '多')
  expect(view.emitted('override')).toEqual([[text]])
  await view.setProps({ locked: true })
  expect(button('重置实例文案').disabled).toBe(true)
  await view.setProps({ locked: false })
  button('重置实例文案').click()
  expect(view.emitted('override')).toEqual([[text], ['']])
  expect(source.text).toBe('欢迎光临')
  expect(instance.customText).toBeUndefined()
})

it('文案计数独立于输入区，切换实例时同步文案、计数与跟随状态', async () => {
  const view = inspect({ ...instance, customText: '𠮷字' })
  const field = () => view.get('textarea')
  const count = () => view.get('.instance-field .instance-count').text()
  const hint = document.getElementById(field().attributes('aria-describedby') ?? '')
  expect(hint?.textContent).toContain('留空跟随源组件')
  expect(field().element.value).toBe('𠮷字')
  expect(count()).toBe('2 / 500')
  await view.setProps({ node: second })
  expect(field().element.value).toBe('')
  expect(field().element.placeholder).toContain(source.text)
  expect(count()).toBe('0 / 500')
  expect(button('重置实例文案').disabled).toBe(true)
  expect(view.emitted('override')).toBeUndefined()
})

it('源列表分页按文档顺序定位，切换源与引用减少不会停在空页', async () => {
  const copies = Array.from({ length: 12 }, (_, i) => ({ ...instance, name: '页首' + i, id: 'item' + i }))
  const view = inspect(source, {
    schemaVersion: 2,
    pages: [{ id: 'all', name: '目录', nodes: [source, ...copies] }],
  })
  const entries = () => view.findAll('button[aria-label^="定位实例"]')
  const count = entries().length
  button('下一页').click()
  await nextTick()
  await entries()[0].trigger('click')
  expect(view.emitted('locate')).toEqual([['all', copies[count].id]])
  await view.setProps({ doc })
  expect(entries()).toHaveLength(2)
  await view.setProps({ node: other })
  expect(entries()).toHaveLength(0)
  expect(view.text()).toContain('暂无关联实例')
})

it('来源缺失时不误定位其它组件，也不允许解除或覆盖', () => {
  const view = inspect({ ...instance, sourceId: 'missing' })
  expect(view.text()).toContain('未找到源组件')
  expect(button('定位源组件').disabled).toBe(true)
  expect(button('解除关联').disabled).toBe(true)
  expect(view.find('textarea').exists()).toBe(false)
})

const heading = layer('title', { kind: 'heading', text: '主标题' })
const action = layer('action', { kind: 'button', name: '详情按钮', text: '了解详情' })
const container = layer(source.id, {
  kind: 'section',
  reusable: true,
  children: [
    heading,
    layer('nested', { kind: 'section', children: [layer('line', { kind: 'divider' }), action] }),
    layer('calendar', { kind: 'booking' }),
  ],
})
function project(root: DesignNode, copy = instance): DesignDoc {
  return {
    schemaVersion: 2,
    pages: [
      { id: 'home', name: '首页', nodes: [copy] },
      { id: 'work', name: '作品', nodes: [root, other] },
    ],
  }
}
async function chooseChild(view: ReturnType<typeof inspect>, id: string) {
  view.getComponent(NSelect).vm.$emit('update:value', id)
  await nextTick()
}

it('容器仅列出源子树内六类可写图层，单个编辑框按图层 ID 切换，不显示无效根文案', async () => {
  const remaining = (['text', 'image', 'form', 'widget'] as const).map((kind) => layer(kind, { kind }))
  const model = project({ ...container, children: [...container.children, ...remaining] })
  const view = inspect(instance, model)
  expect(view.find('[aria-label="实例根文案"]').exists()).toBe(false)
  const select = view.getComponent(NSelect)
  expect(select.attributes('aria-label')).toBe('选择实例子层')
  expect(select.props('options')?.map((item) => item.value)).toEqual([
    'title',
    'action',
    'text',
    'image',
    'form',
    'widget',
  ])
  expect(view.get('textarea').element.placeholder).toContain('主标题')
  await chooseChild(view, action.id)
  expect(view.findAll('textarea')).toHaveLength(1)
  expect(view.get('textarea').attributes('aria-label')).toBe('实例子层文案')
  expect(view.get('textarea').element.placeholder).toContain('了解详情')
  await view.setProps({ doc: project({ ...container, children: [] }) })
  expect(view.find('textarea').exists()).toBe(false)
  expect(view.findComponent(NSelect).exists()).toBe(false)
  expect(view.text()).toContain('暂无可覆盖的文案')
})

it('新增、修改、清空和重置子层只改变命中项，保留顺序、原始空格及其它图层', async () => {
  const initial = [{ id: heading.id, text: '本页标题' }]
  const copy = { ...instance, textOverrides: initial }
  const view = inspect(copy, project(container, copy))
  const field = () => view.get('textarea')
  expect(field().element.value).toBe('本页标题')
  await chooseChild(view, action.id)
  const text = ' ' + '𠮷'.repeat(498) + ' '
  await field().setValue(text)
  const updated = [...initial, { id: action.id, text }]
  expect(view.emitted('texts')).toEqual([[updated, action.id]])
  await view.setProps({ node: { ...copy, textOverrides: updated } })
  await field().setValue(text + '多')
  expect(view.emitted('texts')).toHaveLength(1)
  await field().setValue('   ')
  expect(view.emitted('texts')?.at(-1)).toEqual([initial, action.id])
  await view.setProps({ node: copy })
  await chooseChild(view, heading.id)
  await field().setValue('改标题')
  expect(view.emitted('texts')?.at(-1)).toEqual([[{ id: heading.id, text: '改标题' }], heading.id])
  await field().setValue('')
  expect(view.emitted('texts')?.at(-1)).toEqual([[], heading.id])
  await field().setValue('再次编辑')
  button('重置实例子层文案').click()
  expect(view.emitted('texts')?.at(-1)).toEqual([[], heading.id])
  expect(view.emitted('override')).toBeUndefined()
  expect(copy.textOverrides).toEqual([{ id: heading.id, text: '本页标题' }])
  expect(action.text).toBe('了解详情')
})

it('源重排仍编辑同一 ID；锁定仅可查看，切换实例不沿用上一个选择和覆盖', async () => {
  const copy = { ...instance, textOverrides: [{ id: action.id, text: '去看看' }] }
  const view = inspect(copy, project(container, copy))
  await chooseChild(view, action.id)
  const changed = { ...container, children: [layer('extra'), { ...action, name: '改名' }, heading] }
  await view.setProps({ doc: project(changed, copy), locked: true })
  expect(view.getComponent(NSelect).props('value')).toBe(action.id)
  expect(view.get('textarea').element.value).toBe('去看看')
  expect(view.get('textarea').element.disabled).toBe(true)
  expect(button('重置实例子层文案').disabled).toBe(true)
  await view.setProps({ node: second, doc: project(changed, second), locked: false })
  expect(view.getComponent(NSelect).props('value')).toBe('extra')
  expect(view.get('textarea').element.value).toBe('')
  expect(view.emitted('texts')).toBeUndefined()
})

it('满 32 项时仍可修改、重置已有覆盖，释放后可继续新增', async () => {
  const children = Array.from({ length: 33 }, (_, i) => layer('item' + i, { text: '同名' }))
  const textOverrides = children.slice(0, 32).map(({ id }) => ({ id, text: '覆盖' }))
  const copy = { ...instance, textOverrides }
  const view = inspect(copy, project({ ...container, children }, copy))
  await chooseChild(view, 'item32')
  expect(view.get('textarea').element.disabled).toBe(true)
  expect(view.text()).toContain('请先重置')
  await chooseChild(view, 'item1')
  const field = view.get('textarea')
  expect(field.element.disabled).toBe(false)
  await field.setValue('替换')
  const replaced = textOverrides.map((item) => (item.id === 'item1' ? { ...item, text: '替换' } : item))
  expect(view.emitted('texts')?.at(-1)).toEqual([replaced, 'item1'])
  button('重置实例子层文案').click()
  const remaining = textOverrides.filter(({ id }) => id !== 'item1')
  expect(view.emitted('texts')?.at(-1)).toEqual([remaining, 'item1'])
  await view.setProps({ node: { ...copy, textOverrides: remaining } })
  await chooseChild(view, 'item32')
  await view.get('textarea').setValue('新增')
  expect(view.emitted('texts')?.at(-1)).toEqual([[...remaining, { id: 'item32', text: '新增' }], 'item32'])
})

it('源组件标记存在子层覆盖的实例，提示移出或删除之前先重置', async () => {
  const copy = { ...instance, textOverrides: [{ id: heading.id, text: '覆盖' }] }
  const view = inspect(container, project(container, copy))
  expect(view.text()).toContain('删除或移出')
  expect(view.text()).toContain('先重置')
  expect(view.get('.instance-target').text()).toContain('覆盖 1')
  await view.setProps({ doc: project(container) })
  expect(view.text()).not.toContain('删除或移出')
})
