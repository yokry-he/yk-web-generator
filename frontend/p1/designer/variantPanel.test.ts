// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NInputNumber, NSelect } from 'naive-ui'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { applyCommand, createHistory, validateDesign } from './engine'
import type { ComponentVariant, DesignDoc, DesignNode, NodePatch } from './model'
import VariantPanel from './VariantPanel.vue'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const blue: ComponentVariant = { id: 'blue', name: '蓝色', style: { background: '#335cec', radius: 0 } }
const red: ComponentVariant = { id: 'red', name: '红色', style: { color: '#dd3322' } }
const source: DesignNode = {
  id: 'source',
  kind: 'button',
  text: '详情',
  children: [],
  reusable: true,
  style: { background: '#ffffff', fontSize: 20 },
  mobile: { radius: 6 },
  variants: [blue, red],
}
const instance: DesignNode = {
  id: 'copy',
  kind: 'instance',
  text: '',
  sourceId: source.id,
  children: [],
  style: { opacity: 80 },
}
function project(root = source, copies: DesignNode[] = []): DesignDoc {
  return {
    schemaVersion: 2,
    pages: [
      { id: 'home', name: '首页', nodes: [{ id: 'box', kind: 'section', text: '', style: {}, children: copies }] },
      { id: 'info', name: '详情', nodes: [root] },
    ],
  }
}
function mountPanel(node = source, doc = project(node)) {
  return mount(VariantPanel, {
    attachTo: document.body,
    global: { stubs: { transition: false } },
    props: { node, doc, locked: false },
  })
}
type Panel = ReturnType<typeof mountPanel>
function button(label: string) {
  const result = Array.from(document.querySelectorAll('button')).find(
    (el) => el.getAttribute('aria-label') === label || el.textContent?.trim() === label,
  )
  if (!result) throw new Error('未找到按钮：' + label)
  return result
}
async function click(label: string) {
  button(label).click()
  await flushPromises()
}
async function type(label: string, value: string) {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="' + label + '"]')!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  return input
}
async function choose(view: Panel, value: string) {
  view.getComponent(NSelect).vm.$emit('update:value', value)
  await nextTick()
}
async function key(el: Element, key: string, isComposing = false) {
  const event = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, isComposing })
  el.dispatchEvent(event)
  await flushPromises()
  return event.defaultPrevented
}
function patches(view: Panel) {
  return view.emitted<[NodePatch]>('patch')?.map(([patch]) => patch) ?? []
}

it('新建只在应用时分配 UUID，名称去空白后计数，样式不混入源、断点或默认值', async () => {
  const view = mountPanel({ ...source, variants: undefined })
  const uuid = vi.spyOn(crypto, 'randomUUID')
  await click('新建变体')
  expect(button('应用变体').disabled).toBe(true)
  const name = '𠮷'.repeat(32)
  await type('变体名称', ' ' + name + ' ')
  expect(document.body.textContent).toContain('32 / 32')
  expect(button('应用变体').disabled).toBe(true)
  await type('变体背景色十六进制值', 'ABCD00')
  expect(button('应用变体').disabled).toBe(false)
  await type('变体名称', name + '多')
  expect(button('应用变体').disabled).toBe(true)
  await type('变体名称', ' ' + name + ' ')
  expect(uuid).not.toHaveBeenCalled()
  expect(patches(view)).toEqual([])
  await click('应用变体')
  expect(uuid).toHaveBeenCalledTimes(1)
  expect(patches(view)).toEqual([
    { variants: [{ id: uuid.mock.results[0].value, name, style: { background: '#abcd00' } }] },
  ])
})

it('组合冲突逐项决定，切换叠加项清空旧选择，保留零值及无冲突字段', async () => {
  const overlay = { ...red, style: { ...red.style, radius: 12, background: '#aa2233' } }
  const variants = [blue, overlay, { id: 'other', name: '备选', style: { radius: 16 } }]
  const view = mountPanel({ ...source, variants })
  await click('组合变体')
  const keepRadius = () => document.querySelector<HTMLInputElement>('[aria-label="组合圆角"] input[value="base"]')!
  keepRadius().click()
  await nextTick()
  const top = view.findAllComponents(NSelect).find((select) => select.attributes('aria-label') === '叠加变体')!
  top.vm.$emit('update:value', 'other')
  await nextTick()
  expect(keepRadius().checked).toBe(false)
  top.vm.$emit('update:value', red.id)
  await nextTick()
  keepRadius().click()
  await nextTick()
  expect(patches(view)).toEqual([])
  await click('应用变体')
  expect(patches(view)[0].variants?.at(-1)?.style).toEqual({ ...overlay.style, radius: 0 })
  expect(overlay.style.radius).toBe(12)
})

it('取消和 Escape 不写入，焦点回到入口；切换选区不沿用草稿', async () => {
  const view = mountPanel()
  const edit = button('编辑变体')
  edit.focus()
  await click('编辑变体')
  const name = await type('变体名称', '未应用')
  expect(document.activeElement).toBe(name)
  await type('变体背景色十六进制值', '#ffbb22')
  await key(name, 'Escape')
  expect(document.activeElement).toBe(edit)
  await click('新建变体')
  await click('取消')
  await click('编辑变体')
  expect(document.querySelector<HTMLInputElement>('[aria-label="变体名称"]')?.value).toBe(blue.name)
  await view.setProps({ node: { ...source, id: 'other' } })
  expect(patches(view)).toEqual([])
  expect(blue.style.background).toBe('#335cec')
})

it('切换源色样不写入，允许只改名称，拒绝重名和空名称，输入法确认不提交', async () => {
  const view = mountPanel()
  await choose(view, red.id)
  await click('编辑变体')
  expect(button('应用变体').disabled).toBe(true)
  await type('变体名称', '  ')
  expect(button('应用变体').disabled).toBe(true)
  await type('变体名称', ' 蓝色 ')
  expect(document.body.textContent).toContain('已存在')
  expect(button('应用变体').disabled).toBe(true)
  const name = await type('变体名称', ' 朱红 ')
  expect(await key(name, 'Enter', true)).toBe(false)
  expect(patches(view)).toEqual([])
  expect(await key(name, 'Enter')).toBe(true)
  expect(patches(view)).toEqual([{ variants: [blue, { ...red, name: '朱红' }] }])
  expect(red.name).toBe('红色')
})

it('逐项重置后禁止空样式；不透明度为零和无阴影仍是有效覆盖', async () => {
  const view = mountPanel()
  await click('编辑变体')
  await click('重置变体背景色')
  await click('重置变体圆角')
  expect(button('应用变体').disabled).toBe(true)
  const numbers = view.findAllComponents(NInputNumber)
  const opacity = numbers.find((input) => input.props('inputProps')?.['aria-label'] === '变体不透明度')!
  opacity.vm.$emit('update:value', 0)
  const shadow = view.findAllComponents(NSelect).find((input) => input.attributes('aria-label') === '变体阴影')!
  shadow.vm.$emit('update:value', 'none')
  await nextTick()
  await click('应用变体')
  expect(patches(view)).toEqual([{ variants: [{ ...blue, style: { opacity: 0, shadow: 'none' } }, red] }])
  expect(blue.style).toEqual({ background: '#335cec', radius: 0 })
})

it('跨页嵌套引用按源和变体双重匹配，确认前新增引用也会阻止删除', async () => {
  const copies = [
    { ...instance, variantId: blue.id },
    { ...instance, sourceId: 'other', variantId: red.id },
  ]
  const view = mountPanel(source, project(source, copies))
  expect(button('删除变体').disabled).toBe(true)
  expect(view.text()).toContain('1 个实例引用')
  expect(button('编辑变体').disabled).toBe(false)
  await choose(view, red.id)
  await click('删除变体')
  expect(patches(view)).toEqual([])
  expect(button('确认删除').disabled).toBe(false)
  await view.setProps({ doc: project(source, [{ ...instance, variantId: red.id }]) })
  expect(button('确认删除').disabled).toBe(true)
  await click('确认删除')
  expect(patches(view)).toEqual([])
  await view.setProps({ doc: project(source, copies) })
  await click('确认删除')
  expect(patches(view)).toEqual([{ variants: [blue] }])
  expect(source.variants).toEqual([blue, red])
})

it('满 8 套只能编辑或删除，锁定及普通图层不能提交', async () => {
  const variants = Array.from({ length: 8 }, (_, i) => ({ ...blue, id: String(i), name: '样式' + i }))
  const view = mountPanel({ ...source, variants })
  expect(button('新建变体').disabled).toBe(true)
  expect(button('删除变体').disabled).toBe(false)
  await click('编辑变体')
  const name = await type('变体名称', '改名')
  await view.setProps({ locked: true })
  await key(name, 'Enter')
  expect(button('编辑变体').disabled).toBe(true)
  expect(button('删除变体').disabled).toBe(true)
  expect(patches(view)).toEqual([])
  await view.setProps({ node: { ...source, reusable: false, variants: undefined } })
  expect(view.text()).toBe('')
})

it('实例只发变体 ID；跟随源使用空串，忽略重复、未知选项、锁定和缺失来源', async () => {
  const view = mountPanel(instance, project(source, [instance]))
  const select = view.getComponent(NSelect)
  expect(select.props('value')).toBe('')
  expect(select.props('options')?.map((option) => option.value)).toEqual(['', blue.id, red.id])
  await choose(view, 'unknown')
  await choose(view, '')
  await choose(view, blue.id)
  await view.setProps({ node: { ...instance, variantId: blue.id } })
  await choose(view, blue.id)
  await choose(view, '')
  await view.setProps({ locked: true })
  expect(select.props('disabled')).toBe(true)
  await choose(view, red.id)
  await view.setProps({ node: { ...instance, sourceId: 'missing' }, locked: false })
  expect(view.text()).toContain('未找到源组件')
  expect(view.findComponent(NSelect).exists()).toBe(false)
  expect(patches(view)).toEqual([{ variantId: blue.id }, { variantId: '' }])
  expect(instance.style).toEqual({ opacity: 80 })
})

it('源无变体时，失效的实例引用仍可清除', async () => {
  const view = mountPanel(instance, project({ ...source, variants: [] }))
  expect(view.getComponent(NSelect).props('disabled')).toBe(true)
  await view.setProps({ node: { ...instance, variantId: 'missing' } })
  expect(view.text()).toContain('已失效')
  expect(view.getComponent(NSelect).props('disabled')).toBe(false)
  await choose(view, '')
  expect(patches(view)).toEqual([{ variantId: '' }])
})

it('生成 ID 失败时保留草稿和错误提示，重试成功才发补丁', async () => {
  const view = mountPanel()
  await click('新建变体')
  await type('变体名称', '次要')
  await type('变体圆角', '5.5')
  vi.spyOn(crypto, 'randomUUID').mockImplementationOnce(() => {
    throw new Error('无法分配 ID')
  })
  await click('应用变体')
  expect(document.body.textContent).toContain('无法生成变体标识')
  expect(patches(view)).toEqual([])
  await click('应用变体')
  expect(patches(view)[0].variants?.at(-1)).toMatchObject({ name: '次要', style: { radius: 5.5 } })
})

it('矩阵同时组合两对，处理冲突、重名和名额后只提交一次，不改已引用变体', async () => {
  const variants = [blue, { ...red, style: { radius: 12, color: '#dd3322' } },
    ...Array.from({ length: 4 }, (_, i) => ({ id: 'v' + i, name: '样式' + i, style: { radius: i + 1 } }))]
  const root = { ...source, variants }
  const doc = project(root, [{ ...instance, variantId: blue.id }])
  const history = createHistory(doc)
  const view = mountPanel(root, doc)
  await click('变体矩阵')
  await vi.waitFor(() => expect(button('蓝色 叠加 红色')).toBeDefined())
  await click('蓝色 叠加 红色')
  await click('红色 叠加 样式0')
  expect(button('蓝色 叠加 样式0').disabled).toBe(true)
  await click('全部基础优先')
  await type('组合名称：蓝色 + 红色', '红色 + 样式0')
  expect(button('新增 2 个变体').disabled).toBe(true)
  await type('组合名称：蓝色 + 红色', '双色')
  expect(patches(view)).toHaveLength(0)
  await click('新增 2 个变体')
  expect(patches(view)).toHaveLength(1)
  history.dispatch('info', { type: 'patch', id: source.id, patch: patches(view)[0] })
  const next = history.doc.pages[1].nodes[0].variants!
  expect(next.slice(0, 6)).toEqual(variants)
  expect(next.slice(6)).toMatchObject([
    { name: '双色', style: { radius: 0, color: '#dd3322' } },
    { name: '红色 + 样式0', style: { radius: 12 } },
  ])
  history.undo()
  expect(history.doc).toBe(doc)
})

it('面板补丁可经引擎完成跨页关联、恢复跟随、删除最后一项，保留实例本地样式', async () => {
  const root = { ...source, variants: [] }
  let doc = project(root, [instance])
  const view = mountPanel(root, doc)
  async function apply(pageId: string, id: string) {
    const patch = patches(view).at(-1)!
    doc = applyCommand(doc, pageId, { type: 'patch', id, patch })
    validateDesign(doc)
    await view.setProps({ doc, node: id === root.id ? doc.pages[1].nodes[0] : doc.pages[0].nodes[0].children[0] })
  }
  await click('新建变体')
  await type('变体名称', '  ' + '𠮷'.repeat(32) + '  ')
  await type('变体边框宽度', '1.5')
  expect(button('应用变体').disabled).toBe(true)
  await type('变体边框宽度', '12')
  await click('应用变体')
  await apply('info', root.id)
  const saved = doc.pages[1].nodes[0]
  const key = saved.variants![0].id
  await view.setProps({ node: instance })
  await choose(view, key)
  await apply('home', instance.id)
  expect(view.props('node')).toEqual({ ...instance, variantId: key })
  await choose(view, '')
  await apply('home', instance.id)
  expect(view.props('node')).toEqual({ ...instance, variantId: '' })
  await view.setProps({ node: saved })
  await click('删除变体')
  await click('确认删除')
  await apply('info', root.id)
  expect(view.props('node').variants).toEqual([])
  expect(patches(view)).toHaveLength(4)
})
