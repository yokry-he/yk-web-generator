import { describe, expect, it } from 'vitest'
import { adaptationCommand, adaptations } from './breakpointAdapt'
import { breakpointLink, linkCommand, previewLink } from './breakpointLink'
import { createHistory } from './engine'
import type { DesignDoc, DesignNode } from './model'

const widths = { mobile: 390, tablet: 768, desktop: 1440 }
function fixture() {
  const title: DesignNode = { id: 'title', kind: 'heading', text: '标题', style: { fontSize: 64 }, children: [] }
  const hero: DesignNode = {
    id: 'hero', kind: 'section', text: '封面', style: { padding: 44, gap: 36, columns: 4 },
    mobile: { padding: 22, minHeight: 300 }, tablet: { gap: 36 },
    children: ['a', 'b', 'c', 'd'].map(id => ({ id, kind: 'text', text: id, style: {}, children: [] })),
  }
  const doc: DesignDoc = { schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes: [hero, title] }] }
  const link = (nodes = [hero], readOnly = false) => breakpointLink(doc, 'p', nodes, readOnly)
  return { title, hero, doc, link }
}

describe('断点自动适配', () => {
  it('按各端预览宽度分别估算，只缩减继承值，保留显式覆盖与同值覆盖', () => {
    const { link } = fixture()
    const items = adaptations(link(), widths)
    expect(items.map(item => [item.device, item.field, item.after])).toEqual([
      ['mobile', 'gap', 16], ['mobile', 'columns', 1],
      ['tablet', 'padding', 32], ['tablet', 'columns', 2],
    ])
    const wider = adaptations(link(), { ...widths, mobile: 650 })
    expect(wider.find(item => item.device === 'mobile' && item.field === 'gap')?.after).toBe(24)
    expect(adaptations(link(), widths, 480).some(item => item.device === 'mobile' && item.field === 'columns')).toBe(false)
  })

  it('跨层多选可分项取舍，同层补丁合并，预览与一次提交相同，单步可撤销重做', () => {
    const { doc, hero, title, link } = fixture()
    const snapshot = link([hero, title])
    expect(snapshot.rows).toHaveLength(0)
    const items = adaptations(snapshot, widths)
    const selected = items.filter(item => item.device === 'mobile' || item.field === 'padding').map(item => item.key)
    const command = adaptationCommand(items, ['mobile', 'tablet'], selected)!
    expect(command.commands).toHaveLength(2)
    const history = createHistory(doc)
    const { draft } = previewLink(doc, 'p', snapshot, command, [])
    expect(history.canUndo).toBe(false)
    const [cover, heading] = draft.pages[0].nodes
    expect(cover.mobile).toEqual({ padding: 22, minHeight: 300, gap: 16, columns: 1 })
    expect(cover.tablet).toEqual({ gap: 36, padding: 32 })
    expect(heading.mobile).toEqual({ fontSize: 32 })
    expect(heading.tablet).toBeUndefined()
    expect(cover.style).toEqual(hero.style)
    expect(hero.mobile).toEqual({ padding: 22, minHeight: 300 })
    history.dispatch('p', command)
    expect(history.doc).toEqual(draft)
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toEqual(draft)
  })

  it('未勾选、目标取消或键失效时不扩大写入范围', () => {
    const { link } = fixture()
    const items = adaptations(link(), widths)
    const keys = items.map(item => item.key)
    expect(adaptationCommand(items, [], keys)).toBeUndefined()
    expect(adaptationCommand(items, ['mobile'], [])).toBeUndefined()
    expect(adaptationCommand(items, ['mobile'], ['失效'])).toBeUndefined()
    expect(adaptationCommand(items, ['tablet'], keys)?.commands).toEqual([
      { type: 'patch', id: 'hero', patch: { tablet: { gap: 36, padding: 32, columns: 2 } } },
    ])
  })

  it('只读、选区过期、固定布局和锁定子树均不出建议', () => {
    const { hero, title, doc, link } = fixture()
    expect(adaptations(link([hero], true), widths)).toEqual([])
    expect(adaptations(link([{ ...hero }]), widths)).toEqual([])
    hero.children[0].locked = true
    expect(adaptations(link(), widths)).toEqual([])
    doc.pages[0].nodes = [hero]
    hero.children = [title]
    hero.style.freeLayout = true
    expect(adaptations(link([title]), widths)).toEqual([])
    expect(adaptations(link(), widths)).toEqual([])
  })

  it('跳过令牌、分项间距、自定义轨道和跨格', () => {
    const { hero, title, link } = fixture()
    title.tokenRefs = [{ field: 'fontSize', tokenId: 'size' }]
    Object.assign(hero.style, { paddingLeft: 24, rowGap: 16, track1: 2 })
    expect(adaptations(link([hero, title]), widths)).toEqual([])
    delete hero.style.track1
    hero.children[0].style.columnSpan = 2
    expect(adaptations(link(), widths)).toEqual([])
  })
})

describe('三端联动试算', () => {
  it('恢复同值覆盖和最后一个端侧字段，区分继承、令牌和未设置', () => {
    const { hero, doc, link } = fixture()
    doc.styleTokens = [{ id: 'space', kind: 'spacing', name: '标准间距', value: 28 }]
    hero.tokenRefs = [{ field: 'padding', tokenId: 'space' }]
    const snapshot = link()
    const fields = ['padding', 'gap', 'minHeight'] as const
    const command = linkCommand(snapshot, 'inherit', ['mobile', 'tablet'], [...fields])!
    const { changes } = previewLink(doc, 'p', snapshot, command, [...fields])
    expect(changes.get('gap')?.cells.tablet).toMatchObject({ value: 36, from: '继承桌面' })
    expect(changes.get('gap')?.affected.has('tablet')).toBe(true)
    expect(changes.get('minHeight')?.cells.mobile).toMatchObject({ value: undefined, from: '默认' })
    expect(changes.get('padding')?.cells.mobile).toMatchObject({ value: 28, from: '令牌 · 标准间距' })
    expect(hero.mobile?.padding).toBe(22)
  })

  it('反向同步桌面时，预览未覆盖端的间接变化，不生成额外覆盖', () => {
    const { doc, link } = fixture()
    const snapshot = link()
    const command = linkCommand(snapshot, 'mobile', ['desktop'], ['padding'])!
    const { changes, draft } = previewLink(doc, 'p', snapshot, command, ['padding'])
    expect(changes.get('padding')?.cells.tablet).toMatchObject({ value: 22, from: '继承桌面' })
    expect(changes.get('padding')?.affected.has('tablet')).toBe(true)
    expect(draft.pages[0].nodes[0].tablet).toEqual({ gap: 36 })
  })
})
