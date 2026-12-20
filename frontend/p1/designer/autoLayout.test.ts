import { describe, expect, it } from 'vitest'
import { suggestLayout, type LayoutMeasure } from './autoLayout'
import { createHistory, makeNode } from './engine'
import type { DesignNode, NodeKind } from './model'

function section(...kinds: NodeKind[]) {
  const node = makeNode('section')
  node.style = { gap: 12 }
  node.children = kinds.map((kind) => makeNode(kind))
  return node
}

function measure(node: DesignNode, width: number, gap = 12): LayoutMeasure {
  return { width, rowGap: gap, columnGap: gap, widths: new Map(node.children.map((child) => [child.id, 96])) }
}

describe('智能布局建议', () => {
  it('窄容器自动单列只调整纵向间距，不固化被断点折叠的横排或分栏', () => {
    const actions = section('button', 'button')
    actions.mobile = { color: '#123456' }
    const narrow = { ...measure(actions, 360), stackAt: 480 }
    const plan = suggestLayout(actions, 'mobile', 'regular', narrow)
    expect(plan?.after).toBe('纵向 · 16 px')
    expect(plan?.command?.patch).toEqual({ mobile: { color: '#123456', gap: 16 } })
    expect(suggestLayout(actions, 'mobile', 'regular', { ...narrow, rowGap: 16 })?.command).toBeUndefined()
    actions.style = { direction: 'row', wrap: true, gap: 12 }
    expect(suggestLayout(actions, 'mobile', 'regular', narrow)).toBeUndefined()

    const cards = section('image', 'image')
    const grid = (width: number) => suggestLayout(cards, 'tablet', 'regular', {
      ...measure(cards, width), stackAt: 480,
    })
    expect(grid(480)?.command?.patch).toEqual({ tablet: { gap: 16 } })
    expect(grid(480.5)?.command?.patch).toEqual({ tablet: { columns: 2, gap: 16 } })
    cards.style.widthMode = 'hug'
    expect(grid(480)?.command?.patch).toEqual({ tablet: { columns: 2, gap: 16 } })
  })

  it('操作组按内容宽度、外边距和密度判断换行，标题与正文保持阅读顺序', () => {
    const node = section('button', 'button')
    node.children[0].style.marginLeft = 10
    const box = measure(node, 215)
    expect(suggestLayout(node, 'mobile', 'compact', box)?.command?.patch)
      .toEqual({ mobile: { direction: 'row', gap: 8 } })
    expect(suggestLayout(node, 'mobile', 'loose', box)?.command?.patch)
      .toEqual({ mobile: { direction: 'row', wrap: true, gap: 24 } })
    const article = section('heading', 'text', 'button')
    article.style = { direction: 'row', wrap: true }
    expect(suggestLayout(article, 'desktop', 'regular', measure(article, 960))?.command?.patch)
      .toEqual({ style: { direction: 'column', wrap: false, gap: 16 } })
  })

  it('按可用空间分栏，考虑固定宽度，已有轨道、跨格与间距令牌不丢失', () => {
    const node = section('section', 'section', 'section')
    const plan = (width: number) => suggestLayout(node, 'desktop', 'regular', measure(node, width))
    expect(plan(880)?.command?.patch.style?.columns).toBe(3)
    expect(plan(490)?.command?.patch.style?.columns).toBe(2)
    expect(plan(320)?.command?.patch.style).toEqual({ gap: 16 })
    node.children[0].style = { widthMode: 'fixed', widthPx: 320 }
    expect(plan(880)?.command?.patch.style?.columns).toBe(2)
    node.style = { columns: 3, track2: 2 }
    expect(plan(320)?.command?.patch.style).toEqual({ columns: 3, track2: 2, gap: 16 })
    delete node.style.track2
    node.children[0].style.columnSpan = 2
    node.tokenRefs = [{ field: 'gap', tokenId: 'spacing' }]
    expect(plan(320)?.command).toBeUndefined()
    node.children[0].style = {}
    expect(plan(320)?.command?.patch.style).toEqual({ columns: 0 })
  })

  it('锁定子树、隐藏、绝对定位、自由、共享、单子项与无宽度都不自动改排', () => {
    const node = section('heading', 'section')
    const plan = () => suggestLayout(node, 'tablet', 'regular', measure(node, 720))
    for (const flag of ['locked', 'hidden', 'reusable'] as const) {
      node.children[0][flag] = true
      expect(plan()).toBeUndefined()
      delete node.children[0][flag]
    }
    node.children[1].children = [{ ...makeNode('text'), locked: true }]
    expect(plan()).toBeUndefined()
    node.children[1].children = []
    node.tablet = { freeLayout: true }
    expect(plan()).toBeUndefined()
    node.tablet = { position: 'absolute' }
    expect(plan()).toBeUndefined()
    node.tablet = {}
    expect(suggestLayout(node, 'tablet', 'loose', measure(node, 0))).toBeUndefined()
    node.children.pop()
    expect(plan()).toBeUndefined()
  })

  it('当前端稀疏写入，嵌套容器同批撤销与重做，匹配方案不写历史', () => {
    const root = section('section', 'section')
    const child = section('heading', 'text')
    root.children[0] = child
    root.style = { columns: 2, rowGap: 12, padding: 12 }
    root.mobile = { color: '#123456' }
    root.tablet = { gap: 32 }
    const doc = { schemaVersion: 2 as const, pages: [{ id: 'home', name: '首页', nodes: [root] }] }
    const history = createHistory(doc)
    const commands = [root, child].map((node) => suggestLayout(node, 'mobile', 'compact', measure(node, 320))!.command!)
    history.dispatch('home', { type: 'batch', commands })
    const result = history.doc.pages[0].nodes[0]
    expect(result.mobile).toEqual({ color: '#123456', columns: 0, rowGap: 8 })
    expect(result.style).toEqual(root.style)
    expect(result.tablet).toEqual(root.tablet)
    expect(result.children[0].mobile).toEqual({ gap: 8 })
    expect(result.children[1]).toEqual(root.children[1])
    const unchanged = { ...measure(result, 320, 8), columnGap: 0 }
    expect(suggestLayout(result, 'mobile', 'compact', unchanged)?.command).toBeUndefined()
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc.pages[0].nodes[0]).toBe(result)
  })
})
