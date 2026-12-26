// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { mergeTracks, trackKey, trackShift, trackWeights } from './autoLayoutTracks'
import { createHistory, makeNode } from './engine'
import type { NodeStyle } from './model'
import LayoutVisual from './LayoutVisual.vue'

enableAutoUnmount(afterEach)

function visual(values: NodeStyle) {
  const node = makeNode('section')
  node.style = values
  return mount(LayoutVisual, { props: {
    workspace: { section: () => node, selected: () => undefined, execute: () => false,
      device: ref('tablet' as const), direct: ref(false), stackAt: () => undefined },
    values, local: { padding: 6 },
  } })
}

describe('可视网格轨道', () => {
  it('精调不累积误差，既有整数精度足够只改相邻列', () => {
    const weights = [20, 30, 50]
    expect(trackShift(weights, 0, 300, 3)).toEqual({ track1: 21, track2: 29 })
    expect(trackShift(weights, 0, 600, 6)).toEqual({ track1: 21, track2: 29 })
    expect(weights).toEqual([20, 30, 50])
    for (const delta of [0, 0.4, NaN, Infinity]) expect(trackShift(weights, 0, 300, delta)).toEqual({})
    expect(trackShift(weights, 0, 0, 20)).toEqual({})
  })

  it('六列比例边界保持未拖动列占比，隐藏列和非轨道字段不变', () => {
    const base = { columns: 6, track1: 2, track4: 3 }
    for (const key of ['Home', 'End', 'ArrowLeft', 'ArrowRight']) {
      const patch = trackKey(trackWeights(base), 1, key, false)!
      const result = trackWeights({ ...base, ...patch })
      const total = result.reduce((sum, n) => sum + n, 0)
      expect(result.every(n => Number.isInteger(n) && n >= 1 && n <= 100)).toBe(true)
      expect(result[0] / total).toBe(2 / 9)
      expect(result[3] / total).toBe(3 / 9)
      expect(result[1] === result[2]).toBe(false)
    }
    expect(mergeTracks({ track1: 4, track6: 9, gap: 7.5 }, base, { track1: 2, track2: 5 }))
      .toEqual({ track2: 5, track6: 9, gap: 7.5 })
  })

  it('按键微调本端并支持一次撤销、重做和边界键', async () => {
    const node = makeNode('section')
    node.style = { columns: 2 }
    node.tablet = { padding: 6 }
    const history = createHistory({ schemaVersion: 2, pages: [{ id: 'p', name: '测试', nodes: [node] }] })
    const wrapper = visual(node.style)
    const grip = wrapper.get('[role="slider"]')
    await grip.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    await grip.trigger('keydown', { key: 'Home' })
    await grip.trigger('keydown', { key: 'End' })
    expect(wrapper.emitted('change')).toEqual([
      [{ padding: 6, track1: 3, track2: 2 }], [{ padding: 6, track2: 100 }], [{ padding: 6, track1: 100 }],
    ])
    const tablet = wrapper.emitted<[NodeStyle]>('change')![0][0]
    history.dispatch('p', { type: 'patch', id: node.id, patch: { tablet } })
    history.undo()
    expect(history.doc.pages[0].nodes[0]).toEqual(node)
    history.redo()
    expect(history.doc.pages[0].nodes[0]).toMatchObject({ style: node.style, tablet })
  })

  it('方向切换后九宫格按视觉方位移动，不跨行、不重复写继承字段', async () => {
    const wrapper = visual({ direction: 'row', align: 'start' })
    const point = wrapper.get('[aria-label="左上对齐"]')
    await point.trigger('keydown', { key: 'ArrowLeft' })
    await point.trigger('keydown', { key: 'ArrowRight' })
    await wrapper.setProps({ values: { direction: 'column' } })
    await point.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('change')).toEqual([
      [{ padding: 6, justify: 'center' }], [{ padding: 6, align: 'center', justify: 'start' }],
    ])
  })
})
