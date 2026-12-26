// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { expect, it } from 'vitest'
import FlowEditor from './FlowEditor.vue'
import { flowSections } from './flowDiagnostics'
import { trialFlow } from './flowTrial'
import type { DesignNode, FlowStep } from './model'

const parent: DesignNode = {
  kind: 'section', id: 'root', text: '外层', style: {}, hidden: true,
  children: [{ kind: 'section', id: 'child', text: '内容', style: {}, children: [] }],
}
const sections = flowSections([parent])
const visible = { sectionId: 'child', state: 'visible' } as const
const notice: FlowStep = { action: 'notice', target: '{{site}}' }

it('读取祖先显隐和前一步的写入；试演初始开关与原项目隔离', () => {
  const steps: FlowStep[] = [
    { ...notice, condition: visible },
    { action: 'scroll', target: 'child' },
    { action: 'show', target: 'root' },
    { action: 'show', target: 'child', condition: visible },
    { action: 'toggle', target: 'child', condition: visible },
    { action: 'navigate', target: 'home', condition: visible },
    { ...notice, condition: { ...visible, state: 'hidden' } },
  ]
  const trace = trialFlow(steps, sections, 7)
  expect(trace.frames.map(frame => frame.result)).toEqual([
    'unmatched', 'invisible', 'executed', 'unchanged', 'executed', 'unmatched', 'executed',
  ])
  expect(trace.frames[0].guard).toBe('上级隐藏')
  expect(trace.frames[4].detail).toBe('可见 → 隐藏')
  expect(trace.after[0]).toEqual({ id: 'child', expanded: false, state: '隐藏' })
  const initial = new Map([['root', true]])
  const partial = trialFlow(steps, sections, 1, initial)
  expect(partial.frames[0].result).toBe('executed')
  expect(partial.done).toBe(false)
  expect(parent.hidden).toBe(true)
  expect(sections.get('root')?.hidden).toBe(true)
  expect(initial.size).toBe(1)
})

it('无效目标和超限流程不执行，滚动与模拟刷新在结束时结算，命中跳转则取消', () => {
  const index = flowSections([{ ...parent, hidden: false, children: [
    { ...parent.children[0], kind: 'instance' },
  ] }])
  const refresh: FlowStep = { action: 'refresh', target: 'root' }
  const scroll: FlowStep = { action: 'scroll', target: 'root' }
  const steps: FlowStep[] = [
    { action: 'hide', target: 'missing' }, refresh, refresh, scroll, scroll,
    { action: 'navigate', target: 'home' }, notice,
  ]
  expect(trialFlow(steps, index, 2).frames[1].detail).toContain('待结算')
  const trial = trialFlow(steps, index, 6)
  expect(trial.cursor).toBe(6)
  expect(trial.done).toBe(true)
  expect(trial.frames.map(frame => frame.detail)).toEqual([
    '目标或条件不可用', '跳转取消刷新', '模拟刷新 · 同目标合并', '被后续滚动替代',
    '跳转取消滚动', '模拟跳转 · 流程结束', '跳转后不执行',
  ])
  expect(trialFlow([refresh], index, 1).frames[0].detail).toContain('不发送请求')
  expect(trialFlow([scroll, { action: 'hide', target: 'root' }], index, 2).frames[0].detail).toContain('取消滚动')
  expect(trialFlow(Array(9).fill(notice), index, 9).frames).toEqual([])
})

it('提示仅替换一层变量，保留未知字段并按码点截断', () => {
  const variables = [{ key: 'site', value: '𠮷'.repeat(121) }]
  expect(trialFlow([notice], sections, 1, undefined, variables).frames[0].detail).toBe('提示：' + '𠮷'.repeat(120))
  expect(trialFlow([notice], sections, 1).frames[0].detail).toBe('提示：{{site}}')
})

it('在光标处插入项目变量，试演显示值而应用只保存模板', async () => {
  const node: DesignNode = { ...parent, kind: 'button', steps: [{ action: 'notice', target: '你好！' }] }
  const page = { id: 'p', name: '首页', nodes: [node] }
  const view = mount(FlowEditor, {
    attachTo: document.body, global: { stubs: { transition: false } },
    props: { node, page, pages: [page], variables: [{ key: 'site', value: '山野' }] },
  })
  async function click(text: string) {
    Array.from(document.querySelectorAll('button')).find(item => item.textContent?.trim() === text)?.click()
    await flushPromises()
  }
  try {
    await view.get('button').trigger('click')
    await flushPromises()
    const input = document.querySelector('textarea')!
    input.setSelectionRange(2, 2)
    view.findAllComponents(NSelect).find(s => s.attributes('aria-label') === '插入提示变量 1')!
      .vm.$emit('update:value', 'site')
    await flushPromises()
    await click('全部试演')
    expect(document.querySelector('.graph-result')?.textContent).toContain('你好山野！')
    expect(view.emitted('patch')).toBeUndefined()
    await click('应用编排')
    expect(view.emitted('patch')).toEqual([[{
      steps: [{ action: 'notice', target: '你好{{site}}！' }], href: '', toggleTarget: '',
    }]])
  } finally {
    view.unmount()
    document.body.replaceChildren()
  }
})
