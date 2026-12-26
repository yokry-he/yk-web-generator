// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import CanvasSurface from './CanvasSurface.vue'
import { liveSite } from './visitor'
import { makeNode, validateDesign } from './engine'
import type { DesignNode } from './model'

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

function render(live: boolean) {
  const widget: DesignNode = {
    ...makeNode('widget'), widget: {
      kind: 'chart', items: [{ label: '已发布', value: '15' }],
      dataset: { feed: 'sales', label: 'name', value: 'amount', pageSize: 8, searchable: false, sortable: false },
    },
  }
  const inner = { ...makeNode('section'), children: [widget] }
  const outer = { ...makeNode('section'), children: [inner] }
  const button: DesignNode = {
    ...makeNode('button'), text: '更新', href: '#', steps: [
      { action: 'refresh', target: outer.id, condition: { sectionId: inner.id, state: 'visible' } },
      { action: 'refresh', target: inner.id },
    ],
  }
  const page = { id:'p', name:'首页', nodes:[button, outer] }
  validateDesign({schemaVersion:2, pages:[page]})
  return mount(CanvasSurface, {
    props:{ page, selectedId:null, device:'desktop', assets:{}, preview:true },
    global:{provide:live ? { [liveSite]: { template:'<div />' } } : {}},
  })
}

it('按条件刷新嵌套容器，仅一次请求，区分合法空态、失败与重试恢复', async () => {
  const response = vi.fn()
    .mockResolvedValueOnce(Response.json([{name:'新数据', amount:20}]))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({}, {status:503}))
    .mockResolvedValueOnce(Response.json([{name:'已恢复', amount:30}]))
  vi.stubGlobal('fetch',response)
  const wrapper = render(true)
  const click = () => wrapper.get('button[aria-label="更新"]').trigger('click')
  await vi.waitFor(() => expect(wrapper.text()).toContain('新数据'))
  await click()
  await vi.waitFor(() => expect(wrapper.text()).toContain('暂无数据'))
  expect(wrapper.text()).not.toContain('已发布')
  expect(response).toHaveBeenCalledTimes(2)
  await click()
  await vi.waitFor(() => expect(wrapper.text()).toContain('更新失败'))
  expect(wrapper.text()).toContain('已发布')
  await click()
  await vi.waitFor(() => expect(wrapper.text()).toContain('已恢复'))
  expect(response).toHaveBeenCalledTimes(4)
})

it('设计器预览不读取公开接口', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch',request)
  const wrapper = render(false)
  await wrapper.get('button[aria-label="更新"]').trigger('click')
  expect(wrapper.text()).toContain('已发布')
  expect(request).not.toHaveBeenCalled()
})
