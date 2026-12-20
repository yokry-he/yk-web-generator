// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { NDropdown, NSelect } from 'naive-ui'
import { nextTick } from 'vue'
import { afterEach, expect, it } from 'vitest'
import FlowEditor from './FlowEditor.vue'
import type { DesignNode, DesignPage, FlowStep } from './model'

function layer(id: string, kind: DesignNode['kind'], props: Partial<DesignNode> = {}): DesignNode {
  return { id, kind, text: id, children: [], style: {}, ...props }
}

function editor(node = layer('btn', 'button'), linked = false) {
  const source = layer('block', 'section', {
    reusable: true,
    children: [node, layer('details', 'section')],
  })
  const page: DesignPage = { id: 'home', name: '首页', nodes: [source, layer('aside', 'section')] }
  const other: DesignPage = { id: 'more', name: '更多', nodes: [layer('elsewhere', 'section')] }
  if (linked) other.nodes.push(layer('inst', 'instance', { sourceId: source.id }))
  return mount(FlowEditor, {
    attachTo: document.body,
    // 默认的 transition-stub 会额外包裹抽屉，导致焦点约束无法定位对话框。
    global: { stubs: { transition: false } },
    props: { node, page, pages: [page, other] },
  })
}

let view: ReturnType<typeof editor>
afterEach(() => {
  view.unmount()
  document.body.replaceChildren()
})

function button(label: string) {
  const found = Array.from(document.querySelectorAll('button')).find(
    (el) => el.getAttribute('aria-label') === label || el.textContent?.trim() === label,
  )
  if (!found) throw new Error('找不到按钮：' + label)
  return found
}
async function click(label: string) {
  button(label).click()
  await flushPromises()
}
function select(label: string) {
  const field = view.findAllComponents(NSelect).find((item) => item.attributes('aria-label') === label)
  if (!field) throw new Error('找不到选项：' + label)
  return field
}
async function choose(label: string, value: string) {
  select(label).vm.$emit('update:value', value)
  await nextTick()
}
async function typeNotice(value: string) {
  const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="提示内容 1"]')!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}
async function toggle(label: string) {
  document.querySelector<HTMLElement>('[aria-label="' + label + '"]')!.click()
  await nextTick()
}
async function escape() {
  document.activeElement!.dispatchEvent(
    new KeyboardEvent('keydown', {
      code: 'Escape',
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    }),
  )
  await flushPromises()
}

it('非按钮和表单没有入口；空编排不能误清基本设置', async () => {
  view = editor(layer('title', 'heading'))
  expect(view.find('button').exists()).toBe(false)
  await view.setProps({ node: layer('btn', 'button', { href: '#', steps: [] }) })
  await click('交互编排')
  expect(document.body.textContent).toContain('按钮点击')
  expect(document.body.textContent).toContain('暂无动作')
  expect(button('应用编排').disabled).toBe(true)
  await click('添加动作')
  await choose('动作类型 1', 'show')
  expect(button('应用编排').disabled).toBe(true)
  await choose('目标容器 1', 'details')
  await toggle('执行条件 1')
  expect(button('应用编排').disabled).toBe(true)
  await choose('条件容器 1', 'aside')
  await choose('容器状态 1', 'hidden')
  expect(view.emitted('patch')).toBeUndefined()
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([
    [
      {
        steps: [{ action: 'show', target: 'details', condition: { sectionId: 'aside', state: 'hidden' } }],
        href: '',
        toggleTarget: '',
      },
    ],
  ])
})

it('编辑条件、排序和删除仅改草稿，取消重开还原，应用只发一次且不带界面字段', async () => {
  const steps: FlowStep[] = [
    { action: 'toggle', target: 'block', condition: { sectionId: 'details', state: 'visible' } },
    { action: 'scroll', target: 'aside' },
  ]
  view = editor(layer('btn', 'button', { steps }))
  await click('交互编排')
  await choose('容器状态 1', 'hidden')
  await click('下移动作 1')
  expect(select('容器状态 2').props('value')).toBe('hidden')
  expect(steps[0].condition?.state).toBe('visible')
  await click('取消')
  expect(view.emitted('patch')).toBeUndefined()
  await click('交互编排')
  expect(select('容器状态 1').props('value')).toBe('visible')
  await click('上移动作 2')
  await click('删除动作 1')
  expect(button('应用编排').disabled).toBe(true)
  await click('确认删除')
  await toggle('执行条件 1')
  await choose('动作类型 1', 'hide')
  const apply = button('应用编排')
  apply.click()
  apply.click()
  await nextTick()
  expect(view.emitted('patch')).toEqual([
    [
      {
        steps: [{ action: 'hide', target: 'block' }],
        href: '',
        toggleTarget: '',
      },
    ],
  ])
  expect(steps).toHaveLength(2)
})

it.each([
  [{ href: '#more' }, { action: 'navigate', target: 'more' }],
  [{ toggleTarget: 'details' }, { action: 'toggle', target: 'details' }],
])('将旧设置 %j 带入草稿，应用后互斥', async (props, step) => {
  view = editor(layer('btn', 'button', { ...props, steps: [] }))
  await click('交互编排')
  expect(select('动作类型 1').props('value')).toBe(step.action)
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([[{ steps: [step], href: '', toggleTarget: '' }]])
})

it.each(['https://example.org/', '#anchor'])('未确认时不覆盖旧链接 %s', async (href) => {
  view = editor(layer('btn', 'button', { href }))
  await click('交互编排')
  await click('添加动作')
  await choose('动作类型 1', 'navigate')
  await choose('目标页面 1', 'home')
  await click('应用编排')
  expect(view.emitted('patch')).toBeUndefined()
  await toggle('确认替换原链接')
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([
    [
      {
        steps: [{ action: 'navigate', target: 'home' }],
        href: '',
        toggleTarget: '',
      },
    ],
  ])
})

it('表单成功提示按码点计数，空白和超长不能提交，不写入按钮字段', async () => {
  view = editor(layer('contact', 'form'))
  await click('交互编排')
  expect(document.body.textContent).toContain('表单验证成功')
  await click('添加动作')
  await choose('动作类型 1', 'notice')
  for (const invalid of [' \n　', '𠮷'.repeat(121)]) {
    await typeNotice(invalid)
    expect(button('应用编排').disabled).toBe(true)
  }
  const target = '𠮷'.repeat(120)
  await typeNotice(target)
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([[{ steps: [{ action: 'notice', target }] }]])
})

it('复制动作独立保留条件，按目标步号调序后可取消或一次应用', async () => {
  const steps: FlowStep[] = [
    { action: 'toggle', target: 'block', condition: { sectionId: 'details', state: 'visible' } },
    { action: 'notice', target: '完成' },
  ]
  view = editor(layer('btn', 'button', { steps }))
  await click('交互编排')
  await click('复制动作 1')
  await choose('容器状态 2', 'hidden')
  expect(select('容器状态 1').props('value')).toBe('visible')
  await click('取消')
  expect(view.emitted('patch')).toBeUndefined()
  await click('交互编排')
  expect(select('动作类型 2').props('value')).toBe('notice')
  await click('复制动作 1')
  await choose('容器状态 2', 'hidden')
  view.findAllComponents(NDropdown)[0].vm.$emit('select', 2)
  await flushPromises()
  expect(select('动作类型 3').element.contains(document.activeElement)).toBe(true)
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([[{
    steps: [
      { action: 'toggle', target: 'block', condition: { sectionId: 'details', state: 'hidden' } },
      steps[1], steps[0],
    ],
    href: '', toggleTarget: '',
  }]])
  expect(steps).toHaveLength(2)
  expect(steps[0].condition?.state).toBe('visible')
})

it('复制跳转并移到带入链接之前时，不能以不可达的原目标绕过替换确认', async () => {
  view = editor(layer('btn', 'button', { href: '#more' }))
  await click('交互编排')
  await click('复制动作 1')
  await choose('目标页面 2', 'home')
  expect(button('应用编排').disabled).toBe(false)
  await click('上移动作 2')
  expect(button('应用编排').disabled).toBe(true)
  await toggle('确认替换原链接')
  expect(button('应用编排').disabled).toBe(false)
})

it('最多八步，删除最后一步后可恢复基本模式', async () => {
  view = editor(layer('btn', 'button', { steps: [{ action: 'hide', target: 'block' }] }))
  await click('交互编排')
  await click('删除动作 1')
  await click('确认删除')
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([[{ steps: [], href: '', toggleTarget: '' }]])
  await click('交互编排')
  for (let i = 0; i < 7; i++) await click('添加动作')
  expect(button('添加动作').disabled).toBe(true)
  expect(button('复制动作 1').disabled).toBe(true)
  expect(button('上移动作 1').disabled).toBe(true)
  expect(button('下移动作 8').disabled).toBe(true)
})

it('关联源只允许自身与内部容器；跨页跳转仍可选，目标失效后禁止应用', async () => {
  view = editor(layer('btn', 'button'), true)
  await click('交互编排')
  await click('添加动作')
  await choose('动作类型 1', 'scroll')
  await toggle('执行条件 1')
  for (const label of ['目标容器 1', '条件容器 1']) {
    expect(
      select(label)
        .props('options')
        ?.map((item) => item.value),
    ).toEqual(['block', 'details'])
  }
  await choose('目标容器 1', 'aside')
  await choose('条件容器 1', 'details')
  expect(button('应用编排').disabled).toBe(true)
  await choose('动作类型 1', 'navigate')
  expect(select('目标页面 1').props('value')).toBeNull()
  await choose('目标页面 1', 'more')
  expect(button('应用编排').disabled).toBe(false)
  await choose('条件容器 1', 'elsewhere')
  expect(button('应用编排').disabled).toBe(true)
  await choose('条件容器 1', 'block')
  await view.setProps({ pages: [view.props('page')] })
  expect(button('应用编排').disabled).toBe(true)
  expect(document.body.textContent).toContain('目标页面已不可用')
})

it('Esc 优先取消删除，再关闭抽屉并将焦点还给入口', async () => {
  view = editor()
  const entry = button('交互编排')
  entry.focus()
  await click('交互编排')
  await click('显示并滚动')
  expect(select('动作类型 1').props('value')).toBe('show')
  expect(select('动作类型 2').props('value')).toBe('scroll')
  await click('删除动作 1')
  expect(document.activeElement).toBe(button('保留'))
  await escape()
  expect(entry.getAttribute('aria-expanded')).toBe('true')
  expect(select('动作类型 1').element.contains(document.activeElement)).toBe(true)
  await escape()
  expect(entry.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(entry)
  expect(view.emitted('patch')).toBeUndefined()
})

it('只为新建显示并滚动组合补齐一次目标，另选和重开已有流程都不联动', async () => {
  view = editor()
  await click('交互编排')
  await click('显示并滚动')
  await choose('目标容器 1', 'details')
  expect(select('目标容器 2').props('value')).toBe('details')
  expect(button('应用编排').disabled).toBe(false)
  await choose('目标容器 2', 'aside')
  expect(select('目标容器 1').props('value')).toBe('details')
  await click('取消')
  expect(view.emitted('patch')).toBeUndefined()
  const steps: FlowStep[] = [{ action: 'show', target: 'details' }, { action: 'scroll', target: 'details' }]
  await view.setProps({ node: layer('other', 'button', { steps }) })
  await click('交互编排')
  await choose('目标容器 1', 'aside')
  expect(select('目标容器 2').props('value')).toBe('details')
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([[{ steps: [{ action: 'show', target: 'aside' }, steps[1]], href: '', toggleTarget: '' }]])
})

it('定位冲突步骤时焦点与原因关联；调序后更新，删除确认中暂停定位，提醒不阻止应用', async () => {
  const steps: FlowStep[] = [
    { action: 'navigate', target: 'more' },
    { action: 'notice', target: '已保存' },
  ]
  view = editor(layer('contact', 'form', { steps }))
  await click('交互编排')
  const locate = '定位第 2 步：跳转后不执行'
  await click(locate)
  expect(select('动作类型 2').element.contains(document.activeElement)).toBe(true)
  const step = document.querySelector('[aria-label="第 2 步"]')!
  expect(document.getElementById(step.getAttribute('aria-describedby')!)?.textContent).toContain('第 1 步跳转')
  await click('删除动作 2')
  expect(button(locate).disabled).toBe(true)
  await escape()
  await click('上移动作 2')
  expect(document.querySelector('[aria-label="编排检查"]')).toBeNull()
  await click('下移动作 1')
  expect(button(locate).disabled).toBe(false)
  expect(view.emitted('patch')).toBeUndefined()
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([[{ steps }]])
})

it('变化的条件实时影响后续诊断，未填完的步骤不参与推断', async () => {
  view = editor(layer('btn', 'button', { steps: [
    { action: 'hide', target: 'block' },
    { action: 'scroll', target: 'details' },
  ] }))
  await click('交互编排')
  await click('定位第 2 步：目标不可见')
  await toggle('执行条件 1')
  expect(document.querySelector('[aria-label="编排检查"]')).toBeNull()
  expect(button('应用编排').disabled).toBe(true)
  await choose('条件容器 1', 'aside')
  expect(document.querySelector('[aria-label="编排检查"]')).toBeNull()
  await toggle('执行条件 1')
  await toggle('执行条件 2')
  await choose('条件容器 2', 'details')
  await click('定位第 2 步：条件不成立')
  await click('取消')
  expect(view.emitted('patch')).toBeUndefined()
})

it('无容器时仍可编排提示后跳转，先提示再终止，表单不含链接字段', async () => {
  const node = layer('contact', 'form')
  view = editor(node)
  const page = { ...view.props('page'), nodes: [node] }
  await view.setProps({ page, pages: [page, view.props('pages')[1]] })
  await click('交互编排')
  expect(document.body.textContent).toContain('本页暂无可用容器')
  await click('提示后跳转')
  expect(button('应用编排').disabled).toBe(true)
  await typeNotice('已收到')
  await choose('目标页面 2', 'more')
  await click('应用编排')
  expect(view.emitted('patch')).toEqual([
    [
      {
        steps: [
          { action: 'notice', target: '已收到' },
          { action: 'navigate', target: 'more' },
        ],
      },
    ],
  ])
})

it('改掉带入的跳转需要确认，切换节点后不能沿用确认或草稿', async () => {
  view = editor(layer('btn', 'button', { href: '#more' }))
  await click('交互编排')
  await choose('目标页面 1', 'home')
  expect(button('应用编排').disabled).toBe(true)
  await toggle('确认替换原链接')
  expect(button('应用编排').disabled).toBe(false)
  await view.setProps({ node: layer('next', 'button', { href: '/old' }) })
  expect(button('交互编排').getAttribute('aria-expanded')).toBe('false')
  await click('交互编排')
  expect(document.body.textContent).toContain('暂无动作')
  await click('添加动作')
  await choose('目标容器 1', 'block')
  expect(button('应用编排').disabled).toBe(true)
  expect(view.emitted('patch')).toBeUndefined()
})
