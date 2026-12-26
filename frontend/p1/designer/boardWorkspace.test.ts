import { expect, it } from 'vitest'
import { alignBoards, boardRect, intersectsBoard, moveBoards, readPositions } from './boardCamera'
import { boardCopy } from './boardCopy'
import { createHistory, makeNode } from './engine'
import type { DesignDoc } from './model'

it('平移缩放后反向框选，部分相交计入，贴边不计入', () => {
  const box = boardRect({ x: 240, y: 180 }, { x: 10, y: 30 }, { x: 20, y: 80, scale: 0.5 })
  expect(box).toEqual({ x: -20, y: -100, width: 460, height: 300 })
  expect([{ x: -400, y: 0 }, { x: 439, y: 199 }, { x: 440, y: -30 }, { x: 0, y: 200 }]
    .map(p => intersectsBoard(p, box))).toEqual([true, true, false, false])
})

it('整组抵达坐标边界仍保留相对位置，缓存能读回全部画板', () => {
  const points = [{ x: 999998, y: 4 }, { x: -30, y: -999997 }]
  const next = moveBoards(points, { x: 30, y: -20 })
  expect(next).toEqual([{ x: 1e6, y: 1 }, { x: -28, y: -1e6 }])
  expect(points[0].x).toBe(999998)
  expect([...readPositions(JSON.stringify(next.map((p, i) => [String(i), p])), ['0', '1']).values()]).toEqual(next)
})

it('六向对齐保持原有顺序和足够的间距，避免同排画板完全重合', () => {
  const points = [{ x: 500, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 900 }]
  expect(alignBoards(points, 'left')).toEqual([{ x: 0, y: 380 }, { x: 0, y: 0 }, { x: 0, y: 900 }])
  expect(alignBoards(points, 'center').every(p => p.x === 250)).toBe(true)
  expect(alignBoards(points, 'right').every(p => p.x === 500)).toBe(true)
  expect(alignBoards(points, 'top').every(p => p.y === 0)).toBe(true)
  expect(alignBoards(points, 'middle').every(p => p.y === 450)).toBe(true)
  expect(alignBoards(points, 'bottom').every(p => p.y === 900)).toBe(true)
  expect(points[0]).toEqual({ x: 500, y: 0 })
})

function project(count = 1): DesignDoc {
  const area = makeNode('section')
  const root = { ...makeNode('section'), children: [area, { ...makeNode('button'), toggleTarget: area.id }] }
  return { schemaVersion: 2, pages: [
    { id: 'a', name: '首页', nodes: [root] },
    { id: 'b', name: '简介', nodes: Array.from({ length: count }, () => makeNode('text')) },
  ] }
}

it.each(['start', 'end'] as const)('跨页复制至 %s 保留原件，内部引用跟随新编号，可一步撤销重做', edge => {
  const doc = project()
  const [source, target] = doc.pages
  const history = createHistory(doc)
  history.dispatch(target.id, boardCopy(source.nodes[0], target, doc.pages, edge))
  const copy = history.doc.pages[1].nodes[edge === 'start' ? 0 : 1]
  expect(history.doc.pages[0]).toBe(source)
  expect(copy.id).not.toBe(source.nodes[0].id)
  expect(copy.children[0].id).not.toBe(source.nodes[0].children[0].id)
  expect(copy.children[1].toggleTarget).toBe(copy.children[0].id)
  history.undo()
  expect(history.doc).toBe(doc)
  history.redo()
  expect(history.doc.pages[1].nodes).toContain(copy)
})

it('嵌套图层复制不带父层，目标超限不写入历史', () => {
  const doc = project(1000)
  const history = createHistory(doc)
  const command = boardCopy(doc.pages[0].nodes[0].children[0], doc.pages[1], doc.pages, 'end')
  expect(command).toMatchObject({ type: 'insert', node: { children: [] }, to: { parentId: null, index: 1000 } })
  expect(() => history.dispatch('b', command)).toThrow()
  expect(history.canUndo).toBe(false)
  expect(history.doc).toBe(doc)
})
