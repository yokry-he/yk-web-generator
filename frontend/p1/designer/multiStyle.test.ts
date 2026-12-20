import { describe, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import { makeInstance } from './instances'
import { multiStyleCommand, multiStyleRows } from './multiStyle'
import type { DesignNode } from './model'

describe('多选样式', () => {
  it('读取实例实际样式；同值不固化来源，源令牌与移动端覆盖继续生效', () => {
    const source = makeNode('button')
    source.reusable = true
    source.style.radius = 6
    source.mobile = { radius: 18 }
    const sources = new Map([[source.id, source]])
    const nodes = [makeInstance(source), makeInstance(source)]
    expect(multiStyleRows(nodes, 'mobile', sources).find((row) => row.key === 'radius')?.value).toBe(18)
    expect(multiStyleCommand(nodes, 'desktop', 'radius', 6, sources)).toBeUndefined()
    source.tokenRefs = [{ field: 'radius', tokenId: 'corner' }]
    expect(multiStyleCommand(nodes, 'desktop', 'radius', 12, sources)).toBeUndefined()
    nodes[0].style.radius = 8
    expect(multiStyleCommand(nodes, 'desktop', 'radius', 12, sources)).toEqual({
      type: 'batch', commands: [{ type: 'patch', id: nodes[0].id, patch: { style: { radius: 12 } } }],
    })
  })

  it('按当前端比较，区分混合、零值、默认和大小写等价颜色', () => {
    const nodes = [makeNode('text'), makeNode('heading')]
    nodes[0].style.color = '#aabbcc'
    nodes[1].style.color = '#AABBCC'
    nodes[0].mobile = { opacity: 0, fontSize: 32 }
    const rows = multiStyleRows(nodes, 'mobile')
    expect(rows.find((row) => row.key === 'opacity')).toMatchObject({ mixed: true, value: undefined })
    expect(rows.find((row) => row.key === 'fontSize')).toMatchObject({ mixed: false, value: 32 })
    expect(rows.find((row) => row.key === 'color')).toMatchObject({ mixed: false, value: '#aabbcc' })
    expect(multiStyleCommand(nodes, 'mobile', 'fontSize', 32)).toBeUndefined()
    expect(multiStyleCommand(nodes, 'desktop', 'color', '#AABBCC')).toBeUndefined()
    expect(multiStyleCommand(nodes, 'mobile', 'opacity', 0)).toEqual({
      type: 'batch', commands: [{ type: 'patch', id: nodes[1].id, patch: { mobile: { opacity: 0 } } }],
    })
  })

  it('整批保留稀疏断点、未修改字段和绑定，撤销重做各一次', () => {
    const nodes = [makeNode('heading'), makeNode('text')]
    nodes[0].mobile = { radius: 7 }
    nodes[0].tablet = { width: 90 }
    nodes[0].tokenRefs = [{ field: 'color', tokenId: 'ink' }]
    const history = createHistory({
      schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes }],
      styleTokens: [{ id: 'ink', name: '前景', kind: 'color', value: '#111111' }],
    })
    const before = history.doc
    history.dispatch('p', multiStyleCommand(nodes, 'mobile', 'fontSize', 22)!)
    const after = history.doc
    expect(after.pages[0].nodes).toEqual([
      { ...nodes[0], mobile: { radius: 7, fontSize: 22 } }, { ...nodes[1], mobile: { fontSize: 22 } },
    ])
    history.undo()
    expect(history.doc).toBe(before)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toBe(after)
  })

  it('保护绑定字段，不把后备值冒充实际令牌值', () => {
    const nodes = [makeNode('heading'), makeNode('text')]
    nodes[0].tokenRefs = [{ field: 'fontSize', tokenId: 'heading' }]
    expect(multiStyleRows(nodes, 'desktop').find((row) => row.key === 'fontSize'))
      .toMatchObject({ mixed: true, protectedCount: 1 })
    expect(multiStyleCommand(nodes, 'desktop', 'fontSize', 30)).toEqual({
      type: 'batch', commands: [{ type: 'patch', id: nodes[1].id, patch: { style: { fontSize: 30 } } }],
    })
    nodes[1].tokenRefs = [...nodes[0].tokenRefs]
    expect(multiStyleCommand(nodes, 'tablet', 'fontSize', 30)).toBeUndefined()
    expect(multiStyleRows(nodes, 'desktop').find((row) => row.key === 'fontSize'))
      .toMatchObject({ mixed: false, protectedCount: 2, value: undefined })
    nodes[0].mobile = { fontSize: 18 }
    nodes[1].mobile = { fontSize: 22 }
    expect(multiStyleRows(nodes, 'mobile').find((row) => row.key === 'fontSize'))
      .toMatchObject({ mixed: true, protectedCount: 2 })
    expect(multiStyleCommand(nodes, 'mobile', 'fontSize', 24)).toBeUndefined()
  })

  it('拒绝无效选区、锁定、非共同属性和非法值，实例未覆盖时不猜测源值', () => {
    const a = makeNode('heading')
    const b = makeNode('image')
    const invalid: DesignNode[][] = [[], [a], [a, a], [a, { ...b, locked: true }]]
    for (const nodes of invalid) {
      expect(multiStyleRows(nodes, 'desktop')).toEqual([])
      expect(multiStyleCommand(nodes, 'desktop', 'opacity', 40)).toBeUndefined()
    }
    expect(multiStyleCommand([a, b], 'desktop', 'fontSize', 40)).toBeUndefined()
    expect(multiStyleCommand([a, b], 'desktop', 'background', '#abc')).toBeUndefined()
    expect(multiStyleCommand([a, b], 'desktop', 'radius', NaN)).toBeUndefined()
    expect(multiStyleRows([makeInstance(a), makeInstance(b)], 'tablet').find((row) => row.key === 'opacity'))
      .toMatchObject({ placeholder: '跟随源', value: undefined })
  })
})
