import { expect, it } from 'vitest'
import { applyCommand } from './engine'
import { indexLayers, layerMoves, layerPosition } from './layerMove'
import type { DesignNode, DesignPage } from './model'

function text(id: string): DesignNode {
  return { id, kind: 'text', text: id, style: {}, children: [] }
}
function box(id: string, ...children: DesignNode[]): DesignNode {
  return { ...text(id), kind: 'section', children }
}
function move(nodes: DesignNode[], id: string, other: DesignNode[] = []) {
  const pages: DesignPage[] = [
    { id: 'p', name: '首页', nodes },
    { id: 'q', name: '组件', nodes: other },
  ]
  return layerMoves(indexLayers(nodes), pages, id)
}

it('同级前后均用移除前槽位，不产生相邻空操作，交给引擎只移动一次', () => {
  const nodes = [text('a'), text('b'), text('c')]
  const resolve = move(nodes, 'b')
  expect(resolve('a', 'after')).toBeNull()
  expect(resolve('c', 'before')).toBeNull()
  expect(resolve('b', 'before')).toBeNull()
  expect(resolve('missing', 'after')).toBeNull()
  expect(move(nodes, 'missing')('c', 'after')).toBeNull()
  expect(resolve('a', 'before')?.to).toEqual({ parentId: null, index: 0 })
  const command = resolve('c', 'after')!
  expect(command).toEqual({ type: 'move', id: 'b', to: { parentId: null, index: 3 } })
  const page = { id: 'p', name: '页面', nodes }
  const next = applyCommand({ schemaVersion: 2, pages: [page] }, page.id, command)
  expect(next.pages[0].nodes.map((node) => node.id)).toEqual(['a', 'c', 'b'])
  expect(nodes.map((node) => node.id)).toEqual(['a', 'b', 'c'])
})

it('可移至根层、跨区块插入、嵌套到末尾和空容器，拒绝叶节点、原位与循环', () => {
  const nodes = [box('left', box('child', text('inner')), text('last')), box('right', text('first')), box('empty')]
  const resolve = move(nodes, 'child')
  expect(resolve('left', 'after')?.to).toEqual({ parentId: null, index: 1 })
  expect(resolve('left', 'inside')?.to).toEqual({ parentId: 'left', index: 2 })
  expect(resolve('first', 'before')?.to).toEqual({ parentId: 'right', index: 0 })
  expect(resolve('right', 'inside')?.to).toEqual({ parentId: 'right', index: 1 })
  expect(resolve('empty', 'inside')?.to).toEqual({ parentId: 'empty', index: 0 })
  expect(resolve('first', 'inside')).toBeNull()
  expect(move(nodes, 'last')('left', 'inside')).toBeNull()
  for (const position of ['before', 'inside', 'after'] as const) {
    expect(move(nodes, 'left')('child', position)).toBeNull()
    expect(resolve('inner', position)).toBeNull()
  }
})

it('锁定保护自身、祖先、后代和目标父链，不限制同一区块内未锁定的其它分支', () => {
  const locked = { ...box('locked', box('child')), locked: true }
  const nodes = [box('parent', locked, text('free')), box('outer')]
  for (const id of ['locked', 'child', 'parent']) expect(move(nodes, id)('outer', 'inside')).toBeNull()
  const resolve = move(nodes, 'outer')
  expect(resolve('locked', 'inside')).toBeNull()
  expect(resolve('child', 'before')).toBeNull()
  expect(resolve('child', 'inside')).toBeNull()
  expect(resolve('free', 'after')).not.toBeNull()
})

it('实例或含实例的子树不能移入任意深度的源组件，跨页覆盖只约束实际离开的源', () => {
  const item = { ...text('instance'), kind: 'instance' as const, sourceId: 'source', text: '' }
  const source = { ...box('source', box('slot', text('label')), box('empty')), reusable: true }
  const nodes = [source, box('wrap', item), box('plain')]
  for (const id of ['instance', 'wrap']) {
    const resolve = move(nodes, id)
    expect(resolve('source', 'inside')).toBeNull()
    expect(resolve('slot', 'inside')).toBeNull()
    expect(resolve('label', 'before')).toBeNull()
    expect(resolve('plain', 'inside')).not.toBeNull()
  }
  expect(move(nodes, 'plain')('instance', 'inside')).toBeNull()
  const copy = { ...item, id: 'copy', textOverrides: [{ id: 'label', text: '标题' }] }
  const resolve = move(nodes, 'slot', [copy])
  expect(resolve('plain', 'inside')).toBeNull()
  expect(resolve('empty', 'inside')).not.toBeNull()
  expect(move(nodes, 'slot')('plain', 'inside')).not.toBeNull()
})

it('按整棵子树的高度计算十层上限', () => {
  let root = box('9')
  for (let i = 8; i >= 1; i--) root = box(String(i), root)
  const resolve = move([root, box('pair', text('last'))], 'pair')
  expect(resolve('8', 'inside')).not.toBeNull()
  expect(resolve('9', 'inside')).toBeNull()
})

it.each([16, 32, 52.5])('按可见行高 %i 计算落点，不依赖画布缩放或固定像素', (height) => {
  expect(layerPosition(true, height * 0.2, height)).toBe('before')
  expect(layerPosition(true, height / 2, height)).toBe('inside')
  expect(layerPosition(true, height * 0.8, height)).toBe('after')
  expect(layerPosition(false, height * 0.4, height)).toBe('before')
  expect(layerPosition(false, height * 0.6, height)).toBe('after')
  expect(layerPosition(true, -1, height)).toBeNull()
  expect(layerPosition(false, 0, 0)).toBeNull()
})
