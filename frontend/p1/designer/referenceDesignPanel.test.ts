// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { Project } from '../studio'
import type { DesignDoc } from './model'
import { blankPage } from './pages'
import { sampleReference } from './referenceDesignImage'
import ReferenceDesign from './ReferenceDesign.vue'

vi.mock('naive-ui', async (original) => ({
  ...(await original<typeof import('naive-ui')>()), useMessage: () => ({ success: vi.fn() }),
}))
vi.mock('./referenceDesignImage', () => ({ sampleReference: vi.fn(), referenceLimits: '测试上限' }))
vi.mock('./CreationSource.vue', () => ({ default: { template: '<div />' } }))
vi.mock('./PlanPreview.vue', () => ({ default: { template: '<div class="sample-preview" />' } }))
enableAutoUnmount(afterEach)

function setup() {
  const page = blankPage('首页')
  const doc: DesignDoc = { pages: [page], schemaVersion: 2 }
  const execute = vi.fn(() => true)
  const project = { id: 'private-id' } as Project
  const props = { doc, page, project, selection: [] as string[], execute, assets: {}, disabled: false }
  const wrapper = mount(ReferenceDesign, { props })
  const input = wrapper.get('input[type="file"]')
  Object.defineProperty(input.element, 'files', { value: [new File([], 'private-file.png')] })
  const canvas = document.createElement('canvas')
  const layout = {
    palette: ['#222222'],
    bands: [{ height: 100, background: '#222222', columns: [{ width: 100, background: '#222222' }], gap: 0, padding: 0 }],
  }
  const result = { canvas, width: 100, height: 100, layout }
  const apply = () => wrapper.findAll('button').find((btn) => btn.text() === '应用参考图')!
  return { props, wrapper, input, result, apply }
}

describe('参考图审阅边界', () => {
  it.each(['doc', 'page', 'selection', 'disabled', 'project'])('%s 变化后不可复用旧预览', async (key) => {
    const { props, wrapper, input, result, apply } = setup()
    vi.mocked(sampleReference).mockResolvedValueOnce(result)
    await input.trigger('change')
    await flushPromises()
    expect(apply().element.disabled).toBe(false)
    expect(wrapper.find('.sample-preview').exists()).toBe(true)
    const next = { doc: { ...props.doc }, page: { ...props.page }, selection: ['other'],
      disabled: true, project: { ...props.project, id: 'other' } }
    await wrapper.setProps({ [key]: next[key as keyof typeof next] })
    await wrapper.setProps(props)
    expect(result.canvas.width).toBe(0)
    expect(wrapper.find('.sample-preview').exists()).toBe(false)
    expect(apply().element.disabled).toBe(true)
    await apply().trigger('click')
    expect(props.execute).not.toHaveBeenCalled()
  })

  it('取消后即使异步结果晚到，也清理画布、结束忙碌并禁止写入', async () => {
    const { props, wrapper, input, result, apply } = setup()
    let finish!: () => void
    vi.mocked(sampleReference).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(result) }))
    await input.trigger('change')
    wrapper.vm.cancel()
    finish()
    await flushPromises()
    expect(wrapper.emitted('busy')).toEqual([[true], [false]])
    expect(result.canvas.height).toBe(0)
    expect(apply().element.disabled).toBe(true)
    expect(props.execute).not.toHaveBeenCalled()
  })
})
