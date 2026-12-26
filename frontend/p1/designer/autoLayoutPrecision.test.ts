// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { suggestLayout } from './autoLayout'
import { makeNode } from './engine'
import LayoutControls from './LayoutControls.vue'
import LayoutPlacement from './LayoutPlacement.vue'
import { guideInput } from './transformRulers'

enableAutoUnmount(afterEach)

describe('布局预设与精调', () => {
  it('手动排列遵守断点、锁定与令牌约束，仅间距不改变原排列', () => {
    const node = makeNode('section')
    node.children = [makeNode('heading'), makeNode('text')]
    node.style = { gap: 12 }
    node.mobile = { padding: 4 }
    const measure = { width: 500, widths: new Map<string, number>(), columnGap: 12, rowGap: 12 }
    const pick = (preset: 'grid' | 'wrap' | 'column' | 'spacing') =>
      suggestLayout(node, 'mobile', 'compact', measure, preset)?.command?.patch.mobile
    expect(pick('grid')).toEqual({ padding: 4, columns: 2, gap: 8 })
    expect(pick('wrap')).toEqual({ padding: 4, direction: 'row', wrap: true, gap: 8 })
    expect(suggestLayout(node, 'mobile', 'compact', { ...measure, stackAt: 500 }, 'grid')?.command?.patch.mobile)
      .toEqual({ padding: 4, gap: 8 })
    node.style = { direction: 'row', wrap: true, gap: 12 }
    expect(pick('column')).toEqual({ padding: 4, direction: 'column', wrap: false, gap: 8 })
    expect(pick('spacing')).toEqual({ padding: 4, gap: 8 })
    node.tokenRefs = [{ field: 'gap', tokenId: 'spacing' }]
    expect(pick('spacing')).toBeUndefined()
    expect(pick('grid')).toEqual({ padding: 4, columns: 2 })
    node.children[0].locked = true
    expect(pick('grid')).toBeUndefined()
  })

  it('分栏比例仅覆盖必要轨道，保留本端其他样式', async () => {
    const node = makeNode('section')
    node.style = { columns: 2, track1: 3, track2: 2 }
    node.mobile = { gap: 10, track2: 4 }
    const wrapper = mount(LayoutPlacement, { props: {
      node, page: { id: 'page', name: '首页', nodes: [node] }, container: true, device: 'mobile',
      values: { ...node.style, ...node.mobile }, inherited: node.style, local: node.mobile,
    } })
    await wrapper.get('.placement-ratios').findAll('button').find((button) => button.text() === '1:2')!.trigger('click')
    expect(wrapper.emitted('change')).toEqual([[{ gap: 10, track1: 1 }]])
  })

  it('分轴拖动只在松手时写一次，取消、移出边界与键盘步进不会污染其他轴', async () => {
    const wrapper = mount(LayoutControls, { props: {
      field: 'gap', values: { columnGap: 8, rowGap: 16 }, local: { rowGap: 16 },
    } })
    const grip = wrapper.get<HTMLElement>('[aria-label="微调水平间距"]')
    grip.element.setPointerCapture = vi.fn()
    grip.element.hasPointerCapture = () => false
    const down = { pointerId: 1, clientX: 20, button: 0 }
    await grip.trigger('pointerdown', down)
    await grip.trigger('pointermove', { ...down, clientX: 44 })
    expect(wrapper.get<HTMLInputElement>('[aria-label="水平间距"]').element.value).toBe('32')
    await grip.trigger('keydown', { key: 'Escape' })
    await grip.trigger('pointerup', { ...down, clientX: 44 })
    expect(wrapper.emitted('change')).toBeUndefined()
    await grip.trigger('pointerdown', down)
    await grip.trigger('pointerup', { ...down, clientX: 200 })
    await grip.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    expect(wrapper.emitted('change')).toEqual([
      [{ rowGap: 16, columnGap: 120 }, undefined],
      [{ rowGap: 16, columnGap: 18 }, 'columnGap'],
    ])
  })

  it('参考线精确到百分之一设计像素，同轴去重、跨轴不冲突', () => {
    const guide = { id: 1, axis: 'x', at: 32 } as const
    const guides = [guide, { ...guide, id: 2, at: 40 }, { ...guide, id: 3, axis: 'y' as const, at: 40.25 }]
    const parse = (text: string) => guideInput(text, guide, guides, 320)
    expect(parse('40.25').value).toEqual({ ...guide, at: 40.25 })
    expect(parse('320').value?.at).toBe(320)
    for (const value of ['', '-1', '40.00', '320.01', '1.001', '1e2']) expect(parse(value).error).toBeTruthy()
  })
})
