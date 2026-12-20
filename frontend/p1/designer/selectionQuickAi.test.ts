// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeProject } from '../studio'
import { makeNode } from './engine'
import { indexLayers } from './layerMove'
import { selectionIssue, selectionLabel, type QuickSelection } from './selectionQuickAi'
import WritingReview from './WritingReview.vue'
import CreationSource from './CreationSource.vue'

vi.mock('naive-ui', async (original) => ({
  ...(await original<typeof import('naive-ui')>()),
  useMessage: () => ({ success: vi.fn() }),
}))
enableAutoUnmount(afterEach)

function fixture() {
  const heading = { ...makeNode('heading'), text: '只改这一项' }
  const section = {
    ...makeNode('section'),
    children: [
      heading,
      { ...makeNode('text'), locked: true, text: '锁定文案' },
      { ...makeNode('button'), reusable: true, text: '共享文案' },
    ],
  }
  const page = { id: 'home', name: '首页', nodes: [section, { ...makeNode('text'), text: '范围外文案' }] }
  const quick: QuickSelection = {
    doc: { schemaVersion: 2, pages: [page] },
    page,
    selection: [section.id],
    device: 'desktop',
    label: selectionLabel([section]),
  }
  return { heading, section, page, quick }
}

async function open(empty = false) {
  const { heading, quick } = fixture()
  const execute = vi.fn(() => true)
  const cancel = vi.fn()
  const wrapper = mount(WritingReview, {
    props: {
      ...quick,
      selection: empty ? [] : quick.selection,
      initial: 'writing',
      quick,
      project: makeProject('验收', 0, 'cafe'),
      assets: {},
      execute,
    },
    global: {
      stubs: {
        teleport: true,
        CreationSource: { template: '<div />', methods: { cancel } },
      },
    },
  })
  await nextTick()
  const apply = () => wrapper.findAll('button').find((item) => item.text().includes('应用所选'))!
  return { wrapper, heading, quick, execute, cancel, apply }
}

describe('画布 AI 修改选区', () => {
  it('无选择、失效图层、锁定上级、隐藏和复用子树均有明确的阻止原因', () => {
    const { page, section, heading } = fixture()
    const check = () => selectionIssue([heading, page.nodes[1]], indexLayers(page.nodes))
    expect(check()).toBe('')
    expect(selectionIssue([], indexLayers(page.nodes))).toContain('先在画布')
    expect(selectionIssue([heading], indexLayers([]))).toContain('已变化')
    expect(selectionLabel([heading, section, page.nodes[1]])).toContain('共 3 层')
    section.reusable = true
    expect(check()).toContain('共享')
    section.hidden = true
    expect(check()).toContain('隐藏')
    section.locked = true
    expect(check()).toContain('锁定')
  })

  it('异步打开前已清空选区时不会把整页作为改写输入', async () => {
    const { wrapper, apply } = await open(true)
    expect(wrapper.get('[role="alert"]').text()).toContain('选区已更改')
    expect(wrapper.findComponent(CreationSource).exists()).toBe(false)
    expect(apply().element.disabled).toBe(true)
  })

  it('只发送当前容器内可编辑的原文，确认后只写目标，保持单批命令', async () => {
    const { wrapper, heading, execute, apply } = await open()
    const source = wrapper.getComponent(CreationSource)
    const request = source.attributes('request')
    expect(request).toContain(heading.text)
    expect(request).not.toMatch(/范围外文案|锁定文案|共享文案/)
    expect(wrapper.find('[aria-label="参考范围"], [aria-label="创作任务"]').exists()).toBe(false)
    source.vm.$emit('result', JSON.stringify({ changes: [{ key: 'T1', text: '已修改' }] }))
    await nextTick()
    expect(apply().element.disabled).toBe(true)
    await wrapper.get('[role="checkbox"]').trigger('click')
    await apply().trigger('click')
    expect(execute).toHaveBeenCalledExactlyOnceWith({
      type: 'batch',
      commands: [{ type: 'patch', id: heading.id, patch: { text: '已修改' } }],
    })
  })

  it.each(['换选', '清空', '换页', '文档', '断点', '只读'])('%s后作废提案，恢复选区也不复活', async (reason) => {
    const { wrapper, quick, heading, execute, cancel, apply } = await open()
    wrapper.getComponent(CreationSource).vm.$emit('result', JSON.stringify({ changes: [{ key: 'T1', text: '旧提案' }] }))
    await nextTick()
    await wrapper.get('[role="checkbox"]').trigger('click')
    expect(apply().element.disabled).toBe(false)
    // 换到唯一可改写的子层时，原文列表完全相同，仍须比较选区本身。
    if (reason === '换选') await wrapper.setProps({ selection: [heading.id] })
    if (reason === '清空') await wrapper.setProps({ selection: [] })
    if (reason === '换页') await wrapper.setProps({ page: { ...quick.page, id: 'other' } })
    if (reason === '文档') await wrapper.setProps({ doc: { ...quick.doc } })
    if (reason === '断点') await wrapper.setProps({ device: 'mobile' })
    if (reason === '只读') await wrapper.setProps({ readOnly: true })
    expect(cancel).toHaveBeenCalled()
    await wrapper.setProps({ ...quick, readOnly: false })
    expect(wrapper.findComponent(CreationSource).exists()).toBe(false)
    expect(apply().element.disabled).toBe(true)
    await apply().trigger('click')
    expect(execute).not.toHaveBeenCalled()
  })
})
