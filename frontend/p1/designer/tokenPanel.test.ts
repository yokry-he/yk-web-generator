// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { applyCommand, validateDesign } from './engine'
import type { Command, DesignDoc, DesignNode, StyleToken } from './model'
import TokenPanel from './TokenPanel.vue'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const blue: StyleToken = { id: 'blue', name: '主色', kind: 'color', value: '#123abc' }
const red: StyleToken = { id: 'red', name: '警告', kind: 'color', value: '#ee1100' }
const space: StyleToken = { id: 'space', name: '留白', kind: 'spacing', value: 16 }
const text: DesignNode = { id: 'title', kind: 'heading', text: '标题', children: [], style: {}, mobile: { color: '#ffffff' } }

function project(styleTokens?: StyleToken[], other: DesignNode[] = []): DesignDoc {
  return {
    schemaVersion: 2,
    styleTokens,
    pages: [
      { id: 'home', name: '首页', nodes: [text] },
      { id: 'about', name: '关于', nodes: [{ id: 'box', kind: 'section', text: '', style: {}, children: other }] },
    ],
  }
}
function setup(doc = project([blue, red, space]), node?: DesignNode) {
  const execute = vi.fn((_command: Command) => true)
  const view = mount(TokenPanel, { attachTo: document.body, props: { doc, node, locked: false, execute } })
  function button(label: string) {
    const match = view.findAll('button').find((el) => el.attributes('aria-label') === label || el.text() === label)
    if (!match) throw new Error('找不到按钮 ' + label)
    return match
  }
  function select(label: string) {
    const match = view.findAllComponents(NSelect).find((el) => el.attributes('aria-label') === label)
    if (!match) throw new Error('找不到选择器 ' + label)
    return match
  }
  async function choose(label: string, value: string) {
    select(label).vm.$emit('update:value', value)
    await nextTick()
  }
  const input = (label: string) => view.get<HTMLInputElement>('input[aria-label="' + label + '"]')
  const click = (label: string) => button(label).trigger('click')
  return { view, execute, button, click, select, choose, input }
}

it('空项目可新建，名称按去空白后的码点计数，颜色只接受六位十六进制', async () => {
  const { view, button, click, input, execute } = setup(project())
  const uuid = vi.spyOn(crypto, 'randomUUID')
  expect(view.text()).toContain('暂无令牌')
  await click('新建令牌')
  const name = input('令牌名称')
  expect(document.activeElement).toBe(name.element)
  const long = '𠮷'.repeat(32)
  await name.setValue(' ' + long + ' ')
  for (const invalid of ['#abc', '#123456ff', 'abcdef', '#12345G']) {
    await input('令牌值').setValue(invalid)
    expect(button('应用令牌').element.disabled).toBe(true)
  }
  await input('令牌值').setValue('#Fa12Ab')
  for (const invalid of ['  ', long + '多']) {
    await name.setValue(invalid)
    expect(button('应用令牌').element.disabled).toBe(true)
  }
  await name.setValue(' ' + long + ' ')
  await name.trigger('keydown', { key: 'Enter', isComposing: true })
  expect(uuid).not.toHaveBeenCalled()
  await name.trigger('keydown', { key: 'Enter' })
  expect(uuid).toHaveBeenCalledTimes(1)
  expect(execute).toHaveBeenCalledExactlyOnceWith({
    type: 'styleTokens',
    styleTokens: [{ id: uuid.mock.results[0].value, name: long, kind: 'color', value: '#Fa12Ab' }],
  })
})

it.each([
  ['spacing', 0, 200],
  ['radius', 0, 200],
  ['fontSize', 10, 128],
] as const)('%s 校验上下限，空值和非十进制输入不能提交', async (kind, min, max) => {
  const { button, click, input, choose, execute } = setup()
  await click('新建令牌')
  await choose('令牌类型', kind)
  await input('令牌名称').setValue('正文')
  for (const invalid of ['', ' ', '0x10', '12px', String(min - 0.1), String(max + 0.1)]) {
    await input('令牌值').setValue(invalid)
    expect(button('应用令牌').element.disabled).toBe(true)
  }
  for (const valid of [min, 15.5, max]) {
    await input('令牌值').setValue(String(valid))
    expect(button('应用令牌').element.disabled).toBe(false)
  }
  await click('应用令牌')
  expect(execute).toHaveBeenCalledExactlyOnceWith({
    type: 'styleTokens', styleTokens: [blue, red, space, { id: expect.any(String), name: '正文', kind, value: max }],
  })
})

it('跨页嵌套引用逐字段计数，禁止删除，编辑保留标识和类型且不可重名', async () => {
  const used: DesignNode = {
    ...text, id: 'nested',
    tokenRefs: [{ field: 'color', tokenId: blue.id }, { field: 'background', tokenId: blue.id }],
  }
  const doc = project([blue, red], [used])
  const { view, button, click, input, execute } = setup(doc)
  expect(view.text()).toContain('2 处引用')
  expect(button('删除令牌').element.disabled).toBe(true)
  await click('编辑令牌')
  expect(button('应用令牌').element.disabled).toBe(true)
  await input('令牌名称').setValue(' 警告 ')
  expect(view.text()).toContain('已存在')
  expect(button('应用令牌').element.disabled).toBe(true)
  await input('令牌名称').setValue(' 品牌 ')
  await input('令牌值').setValue('#987654')
  await click('应用令牌')
  expect(execute).toHaveBeenCalledExactlyOnceWith({
    type: 'styleTokens', styleTokens: [{ ...blue, name: '品牌', value: '#987654' }, red],
  })
  expect(doc.styleTokens?.[0].name).toBe('主色')
  expect(() => validateDesign(applyCommand(doc, 'home', execute.mock.calls[0][0]))).not.toThrow()
})

it('切换令牌只影响面板，确认删除时再次检查引用，最后一项删除发送空数组', async () => {
  const { view, click, button, choose, execute } = setup()
  await choose('项目令牌', red.id)
  await click('删除令牌')
  expect(view.text()).toContain('「警告」')
  expect(document.activeElement).toBe(button('取消').element)
  await click('取消')
  await click('删除令牌')
  const linked: DesignNode = { ...text, id: 'nested', tokenRefs: [{ field: 'color', tokenId: red.id }] }
  await view.setProps({ doc: project([blue, red, space], [linked]) })
  expect(button('确认删除').element.disabled).toBe(true)
  expect(execute).not.toHaveBeenCalled()
  await view.setProps({ doc: project([blue, red, space]) })
  await click('确认删除')
  expect(execute).toHaveBeenLastCalledWith({ type: 'styleTokens', styleTokens: [blue, space] })
  await view.setProps({ doc: project([space]) })
  await click('删除令牌')
  await click('确认删除')
  expect(execute).toHaveBeenLastCalledWith({ type: 'styleTokens', styleTokens: [] })
})

it('满 64 项仍可编辑，撤销换掉目标或按 Escape 取消不会写回草稿', async () => {
  const tokens = Array.from({ length: 64 }, (_, i) => ({ ...blue, id: String(i), name: '主色' + i }))
  const { view, click, button, input, execute } = setup(project(tokens))
  expect(button('新建令牌').element.disabled).toBe(true)
  await click('编辑令牌')
  await input('令牌名称').setValue('临时')
  await input('令牌名称').trigger('keydown', { key: 'Escape' })
  await click('编辑令牌')
  expect(input('令牌名称').element.value).toBe('主色0')
  await view.setProps({ doc: project(tokens.slice(1)) })
  expect(view.find('input[aria-label="令牌名称"]').exists()).toBe(false)
  expect(execute).not.toHaveBeenCalled()
})

it('生成标识和执行失败时保留草稿并可重试', async () => {
  const { view, click, input, execute } = setup()
  await click('新建令牌')
  await input('令牌名称').setValue('强调')
  await input('令牌值').setValue('#112233')
  vi.spyOn(crypto, 'randomUUID').mockImplementationOnce(() => { throw new Error('无安全上下文') })
  await click('应用令牌')
  expect(view.text()).toContain('无法生成令牌标识')
  expect(execute).not.toHaveBeenCalled()
  execute.mockReturnValueOnce(false)
  await click('应用令牌')
  expect(view.text()).toContain('令牌未更新')
  expect(input('令牌名称').element.value).toBe('强调')
  await click('应用令牌')
  expect(execute).toHaveBeenCalledTimes(2)
  expect(view.find('[role="alert"]').exists()).toBe(false)
})

it('按类型即时绑定、替换和解绑，只更新指定字段，保留断点和其他引用', async () => {
  let doc = project([blue, red, space])
  const { view, execute, choose, select, click } = setup(doc, text)
  expect(view.text()).toContain('断点覆盖值优先')
  expect(select('绑定令牌').props('options')?.map((option) => option.value)).toEqual([blue.id, red.id])
  await choose('绑定令牌', space.id)
  await choose('绑定令牌', 'unknown')
  expect(execute).not.toHaveBeenCalled()
  async function check(refs: DesignNode['tokenRefs']) {
    const command = execute.mock.calls.at(-1)![0]
    expect(command).toEqual({ type: 'patch', id: text.id, patch: { tokenRefs: refs } })
    doc = applyCommand(doc, 'home', command)
    validateDesign(doc)
    const node = doc.pages[0].nodes[0]
    expect(node.mobile).toEqual(text.mobile)
    await view.setProps({ doc, node })
  }
  await choose('绑定令牌', blue.id)
  await check([{ field: 'color', tokenId: blue.id }])
  await choose('绑定令牌', blue.id)
  expect(execute).toHaveBeenCalledTimes(1)
  await choose('样式字段', 'padding')
  expect(select('绑定令牌').props('options')?.map((option) => option.value)).toEqual([space.id])
  await choose('绑定令牌', space.id)
  await check([{ field: 'color', tokenId: blue.id }, { field: 'padding', tokenId: space.id }])
  await choose('样式字段', 'color')
  await choose('绑定令牌', red.id)
  await check([{ field: 'padding', tokenId: space.id }, { field: 'color', tokenId: red.id }])
  await click('解绑')
  await check([{ field: 'padding', tokenId: space.id }])
  await choose('样式字段', 'padding')
  await click('解绑')
  await check([])
})

it('每个字段仅列出同类令牌，颜色、间距和数值类型相互隔离', async () => {
  const radius: StyleToken = { id: 'round', kind: 'radius', name: '卡片', value: 12 }
  const font: StyleToken = { id: 'size', kind: 'fontSize', name: '正文', value: 18 }
  const { select, choose } = setup(project([blue, space, radius, font]), { ...text, kind: 'section' })
  const expected = {
    color: blue.id, background: blue.id, borderColor: blue.id, padding: space.id,
    gap: space.id, radius: radius.id, fontSize: font.id,
  }
  for (const [field, id] of Object.entries(expected)) {
    await choose('样式字段', field)
    expect(select('绑定令牌').props('options')?.map((option) => option.value)).toEqual([id])
  }
})

it('选择器在键盘焦点上提供中文名称、当前值和展开状态', async () => {
  const { select } = setup(project([blue]), text)
  const picker = select('项目令牌')
  const target = picker.get('[tabindex="0"]')
  expect(target.attributes('aria-label')).toContain('项目令牌：主色')
  expect(target.attributes('aria-expanded')).toBe('false')
  picker.vm.$emit('update:show', true)
  await nextTick()
  expect(target.attributes('aria-expanded')).toBe('true')
  expect(select('样式字段').get('[tabindex="0"]').attributes('aria-label')).toContain('样式字段：文字色')
})

it('缺少单选或锁定时拒绝绑定和解绑，项目令牌仍可管理', async () => {
  const { view, select, choose, button, execute } = setup()
  expect(select('样式字段').props('disabled')).toBe(true)
  await choose('绑定令牌', red.id)
  const linked: DesignNode = { ...text, tokenRefs: [{ field: 'color', tokenId: blue.id }] }
  for (const locked of [true, false]) {
    await view.setProps({ node: { ...linked, locked: !locked }, locked })
    expect(select('绑定令牌').props('disabled')).toBe(true)
    expect(button('解绑').element.disabled).toBe(true)
    expect(button('新建令牌').element.disabled).toBe(false)
    await choose('绑定令牌', red.id)
  }
  expect(execute).not.toHaveBeenCalled()
})

it('仅容器、表单和实例提供子项间距，命令失败不伪造选中状态', async () => {
  const { view, select, choose, execute } = setup(project([space]), text)
  const hasGap = () => select('样式字段').props('options')?.some((option) => option.value === 'gap')
  expect(hasGap()).toBe(false)
  for (const kind of ['section', 'form', 'instance'] as const) {
    await view.setProps({ node: { ...text, id: kind, kind } })
    expect(hasGap()).toBe(true)
    await choose('样式字段', 'gap')
    execute.mockReturnValueOnce(false)
    await choose('绑定令牌', space.id)
    expect(view.text()).toContain('绑定未更新')
    expect(select('绑定令牌').props('value')).toBeNull()
    expect(execute).toHaveBeenLastCalledWith({
      type: 'patch', id: kind, patch: { tokenRefs: [{ field: 'gap', tokenId: space.id }] },
    })
  }
})

it('回车只保存一次主题，拒绝重名和输入法确认；删除须再次确认且不改变生效值', async () => {
  const doc = project([blue, space])
  const { view, click, input, execute, button } = setup(doc)
  await click('另存当前')
  const field = input('主题名称')
  expect(document.activeElement).toBe(field.element)
  await field.setValue('  晴天 ')
  await field.trigger('keydown', { key: 'Enter', isComposing: true })
  expect(execute).not.toHaveBeenCalled()
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  field.element.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(execute).toHaveBeenCalledOnce()
  const updated = applyCommand(doc, 'home', execute.mock.calls[0][0])
  await view.setProps({ doc: updated })
  expect(updated.styleThemes?.[0].name).toBe('晴天')
  expect(view.find('input[aria-label="主题名称"]').exists()).toBe(false)
  await click('另存当前')
  await input('主题名称').setValue('晴天')
  expect(button('保存主题').element.disabled).toBe(true)
  await input('主题名称').trigger('keydown', { key: 'Escape' })
  await click('删除主题')
  expect(execute).toHaveBeenCalledOnce()
  await click('确认删除主题')
  expect(execute).toHaveBeenLastCalledWith({ type: 'styleThemes', styleThemes: [] })
  expect(applyCommand(updated, 'home', execute.mock.calls[1][0])).toEqual(doc)
})

it('预览不写入，失败显示提示；字体和字重按预设保存', async () => {
  const used: DesignNode = { ...text, id: 'nested', tokenRefs: [{ field: 'color', tokenId: blue.id }] }
  const { view, click, choose, input, execute } = setup(project([blue], [used]))
  expect(view.text()).toContain('影响 1 处绑定')
  expect(execute).not.toHaveBeenCalled()
  execute.mockReturnValueOnce(false)
  await click('应用主题')
  expect(view.text()).toContain('主题未应用')
  for (const [kind, value] of [['fontFamily', 'mono'], ['weight', '600']]) {
    await click('新建令牌')
    await input('令牌名称').setValue('示例')
    await choose('令牌类型', kind)
    await choose('令牌值', value)
    await click('应用令牌')
    expect(execute).toHaveBeenLastCalledWith({
      type: 'styleTokens', styleTokens: [blue, expect.objectContaining({ kind, value: kind === 'weight' ? 600 : value })],
    })
  }
})
