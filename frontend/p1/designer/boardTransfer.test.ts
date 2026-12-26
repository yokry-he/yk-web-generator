import { it, expect } from 'vitest'
import { createHistory, makeNode } from './engine'
import type { DesignDoc, DesignNode } from './model'
import { readPositions } from './boardCamera'
import { overlayImage } from './appearanceStyle'
import { captureAppearance } from './styleClipboard'

const root = { ...makeNode('section'), id: 'move', children: [makeNode('text')] }
const move = { type: 'transferRoot', id: root.id, destination: 'b', edge: 'start' } as const
function project(from: DesignNode[] = [root], to = [makeNode('text')]): DesignDoc {
  return { schemaVersion: 2, pages: [{ id: 'a', name: '首页', nodes: from }, { id: 'b', name: '关于', nodes: to }] }
}
it('原子移动保持子树、标识及顺序，撤销恢复两页', () => {
  const doc = project()
  const history = createHistory(doc)
  history.dispatch('a', move)
  expect(history.doc.pages[0].nodes).toHaveLength(0)
  expect(history.doc.pages[1].nodes[0]).toBe(root)
  history.undo()
  expect(history.doc).toBe(doc)
  history.redo()
  expect(history.doc.pages[1].nodes[1]).toBe(doc.pages[1].nodes[0])
})
it('锁定子层、跨页后断开的交互及单页容量超限均不污染历史', () => {
  const full = Array.from({ length: 999 }, () => makeNode('text'))
  for (const doc of [
    project([{ ...root, children: [{...makeNode('text'), locked: true}] }]),
    project([root, { ...makeNode('button'), steps: [{ action: 'hide', target: root.id }] }]),
    project([root], full),
  ]) {
    const history = createHistory(doc)
    expect(() => history.dispatch('a', move)).toThrow()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
  }
})
it('位置缓存忽略异常坐标及本项目不存在的画板', () => {
  expect([...readPositions(JSON.stringify([['a',{x:20,y:10}],['b',{x:1,y:1}],['c',{x:1e10,y:0}]]), ['a','c'])])
    .toEqual([['a', { x:20,y:10 }]])
})
it('两层渐变独立定位、复制终色且拒绝非法数值', () => {
  const style = { overlayColor: '#000000', overlayEnd: '#ffcc33', overlayEndOpacity: 50,
    overlayX: 25, overlayY: 80, overlayType: 'radial' as const }
  expect(overlayImage(style)).toBe('radial-gradient(ellipse at 25% 80%, #00000073, #ffcc3380)')
  expect(overlayImage({ ...style, overlayEnd: '' })).toContain('transparent')
  expect(captureAppearance({ ...root, style }, undefined, 'desktop')).toMatchObject(style)
  expect(() => createHistory(project([{...root, style:{...style, overlayX:101}}]))).toThrow()
})
