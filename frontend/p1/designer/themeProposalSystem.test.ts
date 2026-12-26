import { describe, expect, it } from 'vitest'
import { projectStyles } from './designSystem'
import { createHistory, validateDesign } from './engine'
import { sourcesFor } from './instances'
import type { DesignDoc, DesignNode } from './model'
import { themeMix, themeSession } from './themeProposal'

function project(): DesignDoc {
  const text: DesignNode = {
    id: 'private-text', text: '私有正文', kind: 'text', style: { fontSize: 15, color: '#424242' }, children: [],
  }
  return {
    schemaVersion: 2,
    styleTokens: [{ id: 'private-token', name: '内部主色', kind: 'color', value: '#223344' }],
    pages: [{ id: 'home', name: '内部首页', nodes: [{
      id: 'card', text: '卡片', kind: 'section', style: { gap: 8, padding: 12, radius: 10 }, children: [
        text,
        ...['one', 'two'].map((id) => ({ ...text, id, tokenRefs: [{ field: 'color' as const, tokenId: 'private-token' }] })),
        { ...text, id: 'cta', kind: 'button', style: { radius: 8, weight: 500, padding: 9 }, mobile: { padding: 6 } },
      ],
    }] }],
  }
}

describe('视觉规范组合', () => {
  it('项目按同用途引用取样，模型与草案共享值和范围，保留项不能通过导入绕过', () => {
    const session = themeSession(project(), 'home')
    expect(session.inventory).toContainEqual(expect.objectContaining({
      name: '内部主色', bound: true, count: 2, values: '#223344',
    }))
    const plan = session.compose({ color: 'project', type: 'print', space: 'keep', component: 'cobalt' })
    const prompt = plan.request('保留留白')
    expect(prompt).not.toMatch(/private|内部|私有|"key":"gap"/)
    expect(prompt).toContain('字体：书卷')
    const entries = JSON.parse(prompt.split('候选表：')[1])
    expect(entries).toContainEqual(expect.objectContaining({ key: 'ink', samples: ['#424242'], suggested: '#223344' }))
    expect(entries).toContainEqual(expect.objectContaining({ key: 'T1', current: '#223344' }))
    expect(plan.constraint.properties.tokens.items.properties.key.enum).not.toContain('padding')
    expect(() => plan.review('{"tokens":[{"key":"gap","value":16}]}')).toThrow('范围外')
    const review = plan.review(plan.draft())
    expect(review.rows.map((row) => row.key)).not.toContain('T1')
    expect(JSON.parse(review.json).tokens).toEqual(expect.arrayContaining([
      { key: 'ink', value: '#223344' }, { key: 'fontFamily', value: 'serif' }, { key: 'buttonPadding', value: 10 },
    ]))
  })

  it('按组件组选择只写卡片与按钮，保留断点，支持一步撤销与重做', () => {
    const doc = project()
    const plan = themeSession(doc, 'home').compose({ ...themeMix('print'), component: 'spring' })
    const review = plan.review(plan.draft())
    const keys = review.rows.filter((row) => row.group === 'component').map((row) => row.key)
    const { draft, command } = review.plan(doc, keys)
    validateDesign(draft)
    const [card] = projectStyles(draft.pages[0].nodes, sourcesFor(draft).tokens)
    expect(card.style).toEqual({ radius: 12, gap: 8, padding: 12 })
    expect(card.children[3].style).toEqual({ radius: 18, weight: 600, padding: 14 })
    expect(card.children[3].mobile).toEqual({ padding: 6 })
    expect(card.children[0].tokenRefs).toBeUndefined()
    const history = createHistory(doc)
    history.dispatch('home', command)
    history.undo()
    expect(history.doc).toEqual(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toEqual(draft)
  })

  it('跨组共用令牌不可部分修改，分边和固定布局不生成危险绑定', () => {
    const doc = project()
    const card = doc.pages[0].nodes[0]
    const button = card.children[3]
    doc.styleTokens!.push({ id: 'common', name: '共用', kind: 'spacing', value: 8 })
    card.tokenRefs = [{ field: 'gap', tokenId: 'common' }]
    button.tokenRefs = [{ field: 'padding', tokenId: 'common' }]
    button.tablet = { heightMode: 'fixed', paddingLeft: 5 }
    const session = themeSession(doc, 'home')
    expect(session.protectedCount).toBe(1)
    expect(session.request('')).not.toMatch(/"T2"|buttonPadding|buttonWeight/)
    button.tokenRefs = []
    expect(themeSession(doc, 'home').request('')).not.toContain('buttonPadding')
    const empty = session.compose({ color: 'keep', type: 'keep', space: 'keep', component: 'keep' })
    expect(empty.request('')).toBe('')
    expect(empty.size).toBe(0)
    expect(() => empty.review('{"tokens":[{"key":"T1","value":"#010101"}]}')).toThrow('范围外')
  })
})
