// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { NModal } from 'naive-ui'
import { nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import ComponentProperties from './ComponentProperties.vue'
import { createHistory, makeNode } from './engine'
import { makeInstance, resolveInstance } from './instances'
import type { Command, DesignNode } from './model'
import { systemEditorKey } from './systemEditor'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function panel(source: DesignNode, item = makeInstance(source), instance = false) {
  const history = createHistory({
    schemaVersion: 2,
    pages: [{ id: 'home', name: '首页', nodes: [source, item] }],
  })
  const execute = vi.fn((command: Command) => {
    history.dispatch('home', command)
    return true
  })
  const locked = ref(false)
  const view = mount(ComponentProperties, {
    attachTo: document.body,
    props: { source, node: instance ? item : source, instances: [{ node: item }], locked: false },
    global: { provide: { [systemEditorKey]: { execute, locked, selected: ref([]) } } },
  })
  return { view, history, execute, locked }
}
function button(name: string) {
  const result = Array.from(document.querySelectorAll('button')).find(el => el.textContent?.trim() === name)
  if (!result) throw new Error('未找到按钮：' + name)
  return result
}
async function click(name: string) {
  button(name).click()
  await flushPromises()
}
async function type(input: HTMLInputElement, text: string) {
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}
const inputs = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[aria-label^="属性名："]'))

it('跨筛选选择显隐和文本，保留旧文案，按图层顺序一次提交并整批撤销', async () => {
  const title = { ...makeNode('heading'), text: '产品标题' }
  const box = { ...makeNode('section'), children: [title], hidden: true }
  const source = { ...makeNode('section'), reusable: true, children: [box, makeNode('divider')] }
  const item = { ...makeInstance(source), textOverrides: [{ id: title.id, text: '保留我' }] }
  const { history, execute, view } = panel(source, item)
  await click('批量添加')
  const search = document.querySelector<HTMLInputElement>('input[aria-label="搜索图层或源值"]')!
  await type(search, '产品标题')
  expect(document.body.textContent).toContain('保留 1 个实例文案')
  await click('选本页 1 项')
  await type(inputs()[0], ' 主标题 ')
  await type(search, '')
  await click('选本页 1 项')
  expect(execute).not.toHaveBeenCalled()
  await click('添加 2 个属性')
  expect(execute).toHaveBeenCalledOnce()
  const [next, copy] = history.doc.pages[0].nodes
  expect(next.componentProps).toMatchObject([
    { targetId: box.id, name: '容器', kind: 'visible' },
    { targetId: title.id, name: '主标题', kind: 'text' },
  ])
  expect(resolveInstance(copy, next)).toEqual(resolveInstance(item, source))
  await view.setProps({ source: next, node: next })
  expect(view.text()).toMatch(/1 个实例覆盖\s*（含 1 个旧文案）/)
  expect(view.get<HTMLButtonElement>('[aria-label="删除属性：主标题"]').element.disabled).toBe(false)
  history.undo()
  expect(history.canUndo).toBe(false)
  expect(history.doc.pages[0].nodes).toEqual([source, item])
})

it('排除已绑定目标、限制剩余名额，长名称按码点去重，筛选隐藏的错误也阻止提交', async () => {
  const name = '𠮷'.repeat(32)
  const children = Array.from({ length: 17 }, () => ({ ...makeNode('text'), name }))
  const componentProps = children.slice(0, 14).map((node, i) => ({
    id: 'p' + i, targetId: node.id, name: i ? '字段' + i : name, kind: 'text' as const,
  }))
  const { view, execute, locked } = panel({ ...makeNode('section'), reusable: true, children, componentProps })
  await click('批量添加')
  expect(document.querySelectorAll('.batch-row')).toHaveLength(3)
  await click('选前 2 项')
  expect(inputs().map(input => input.value)).toEqual(['𠮷'.repeat(30) + ' 2', '𠮷'.repeat(30) + ' 3'])
  await type(inputs()[1], inputs()[0].value)
  expect(button('添加 2 个属性').disabled).toBe(true)
  await type(inputs()[1], '   ')
  await type(document.querySelector<HTMLInputElement>('input[aria-label="搜索图层或源值"]')!, '无匹配')
  expect(button('添加 2 个属性').disabled).toBe(true)
  await click('1 个属性名有误')
  await type(inputs()[1], '第二项')
  expect(button('添加 2 个属性').disabled).toBe(false)
  locked.value = true
  await nextTick()
  expect(view.getComponent(NModal).props('show')).toBe(false)
  expect(button('批量添加').disabled).toBe(true)
  expect(execute).not.toHaveBeenCalled()
})

it('生成标识失败保留草稿，源被替换后丢弃过期选择', async () => {
  const source = { ...makeNode('heading'), reusable: true }
  const { view, execute } = panel(source)
  await click('批量添加')
  await click('选本页 1 项')
  vi.spyOn(crypto, 'randomUUID').mockImplementationOnce(() => { throw new Error('不可用') })
  await click('添加 1 个属性')
  expect(document.body.textContent).toContain('无法生成属性标识')
  expect(inputs()).toHaveLength(1)
  await view.setProps({ source: { ...source, text: '替换' } })
  expect(view.getComponent(NModal).props('show')).toBe(false)
  expect(execute).not.toHaveBeenCalled()
})

it('仅看覆盖包含旧文案与 false，清空当前输入时保留编辑行，失焦后恢复筛选', async () => {
  const children = [makeNode('section'), makeNode('heading'), makeNode('button')]
  const source: DesignNode = {
    ...makeNode('section'), reusable: true, children,
    componentProps: children.map((node, i) => ({
      id: 'p' + i, targetId: node.id, name: '字段' + i, kind: i ? 'text' : 'visible',
    })),
  }
  const item = { ...makeInstance(source), textOverrides: [{ id: children[1].id, text: '本地' }],
    propValues: [{ id: 'p0', value: false }] }
  const { view, history } = panel(source, item, true)
  await view.get('[role="checkbox"]').trigger('click')
  expect(view.text()).toContain('仅看已覆盖属性（2）')
  expect(view.text()).not.toContain('字段2')
  const input = view.get<HTMLTextAreaElement>('textarea')
  input.element.focus()
  await input.setValue('')
  await view.setProps({ node: history.doc.pages[0].nodes[1] })
  expect(view.get('textarea').element).toBe(input.element)
  input.element.blur()
  await nextTick()
  expect(view.find('textarea').exists()).toBe(false)
  expect(view.text()).toContain('字段0')
})
