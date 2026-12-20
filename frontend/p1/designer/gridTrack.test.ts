// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import type { NodeStyle } from './model'
import { directGrips, directPatch, projectGrip } from './transformDirect'

function measure(style: NodeStyle, columns = '200px 200px 200px', scale = 1) {
  const grid = document.createElement('div')
  grid.style.cssText = 'display:grid;grid-template-columns:' + columns +
    ';grid-template-rows:200px;border:2px solid;padding:18px;column-gap:20px'
  document.body.append(grid)
  const box = { left: 0, top: 0, width: 680, height: 240 }
  const grips = directGrips(grid, box, scale, 'section', style)
  grid.remove()
  return grips
}

describe('直接拖动网格列分界', () => {
  it('用已解析的轨道定位，缩放下避开列间距、边距及其他分界', () => {
    for (const scale of [0.5, 1, 1.5]) {
      const grips = measure({ columns: 3 }, '100px 300px 200px', scale)
      expect(grips.find(g => g.field === 'columnGap')?.x).toBe(130)
      const tracks = grips.filter(g => g.track)
      expect(tracks.map(g => [g.field, g.x])).toEqual([['track1', 130], ['track2', 450]])
      for (const grip of tracks)
        expect(grips.every(g => g === grip || Math.max(Math.abs(g.x - grip.x), Math.abs(g.y - grip.y)) * scale >= 23)).toBe(true)
    }
    expect(measure({ columns: 3, freeLayout: true }).some(g => g.track)).toBe(false)
    expect(measure({ columns: 1 }).some(g => g.track)).toBe(false)
    expect(measure({ columns: 3 }, '600px').some(g => g.track)).toBe(false)
    expect(measure({ columns: 3 }, '1fr 1fr 1fr').some(g => g.track)).toBe(false)
  })

  it('等分列精细换算，不改变非相邻列宽；本端一次提交可一次撤销和重做', () => {
    const node = makeNode('section')
    node.style = { columns: 3, gap: 20 }
    node.mobile = { padding: 18, track5: 9 }
    const doc = { schemaVersion: 2 as const, pages: [{ id: 'p', name: '首页', nodes: [node] }] }
    const history = createHistory(doc)
    const grip = measure(node.style).find(g => g.field === 'track2')!
    const preview = projectGrip(grip, 100, -200)
    expect(preview.value).toBe(300)
    const patch = directPatch(node, 'mobile', preview)!
    expect(preview.split).toMatchObject({ left: 3, right: 1 })
    expect(patch).toEqual({ mobile: { padding: 18, track5: 9, track1: 2, track2: 3 } })
    history.dispatch('p', { type: 'patch', id: node.id, patch })
    expect(history.doc.pages[0].nodes[0].style).toEqual(node.style)
    history.undo()
    expect(history.doc).toBe(doc)
    history.redo()
    expect(history.doc.pages[0].nodes[0].mobile).toEqual(patch.mobile)
  })

  it('已有整数精度足够时只写相邻两列，抖动、锁定和无效输入不落盘', () => {
    const node = makeNode('section')
    node.style = { columns: 3, track1: 20, track2: 30, track3: 50 }
    node.tablet = { gap: 20 }
    const grip = measure(node.style, '120px 180px 300px').find(g => g.field === 'track1')!
    const preview = projectGrip(grip, 6, 0)
    expect(directPatch(node, 'tablet', preview)).toEqual({ tablet: { gap: 20, track1: 21, track2: 29 } })
    expect(directPatch({ ...node, locked: true }, 'tablet', preview)).toBeNull()
    for (const dx of [0, 0.1, NaN, Infinity])
      expect(directPatch(node, 'tablet', projectGrip(grip, dx, 20))).toBeNull()
  })

  it('键盘首尾键与越界拖动使用同一比例边界，不生成零宽列', () => {
    const node = makeNode('section')
    node.style = { columns: 2 }
    const grip = measure(node.style, '310px 310px').find(g => g.field === 'track1')!
    for (const end of [false, true]) {
      const key = projectGrip(grip, 0, 0)
      key.value = end ? Number.MAX_SAFE_INTEGER : 0
      const patch = directPatch(node, 'desktop', key)
      expect(patch).toEqual({ style: { columns: 2, [end ? 'track1' : 'track2']: 100 } })
      expect(directPatch(node, 'desktop', projectGrip(grip, end ? 1000 : -1000, 0))).toEqual(patch)
    }
  })
})
