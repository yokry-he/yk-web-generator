import { expect, it } from 'vitest'
import { planDelivery } from '../delivery/manifest'
import { makeProject } from '../studio'
import { projectStyles, tokenKinds, validToken } from './designSystem'
import { applyCommand, createHistory, makeNode, validateDesign } from './engine'
import { sourcesFor } from './instances'
import { captureTheme, fontFamilies, previewTheme, tokenUsage } from './tokenThemes'
import type { DesignDoc, StyleToken, TokenField } from './model'

function initial(): DesignDoc {
  const doc: DesignDoc = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [makeNode('heading')] }] }
  const { next } = previewTheme([], 'light', tokenUsage(doc))
  doc.styleTokens = next
  return doc
}

it('浅深预设只改颜色；计数跨页、嵌套且忽略未绑定值，撤销、重做和交付投影一致', () => {
  const doc = initial()
  const heading = doc.pages[0].nodes[0]
  heading.tokenRefs = [{ field: 'color', tokenId: 'base-ink' }, { field: 'weight', tokenId: 'base-weight' }]
  heading.mobile = { color: '#ffffff' }
  const box = makeNode('section')
  box.children = [{ ...makeNode('text'), tokenRefs: [{ field: 'color', tokenId: 'base-ink' }] }]
  doc.pages.push({ id: 'next', name: '详情', nodes: [box] })
  const history = createHistory(doc)
  const tokens = doc.styleTokens!
  const saved = captureTheme('  原稿  ', tokens)
  history.dispatch('home', { type: 'styleThemes', styleThemes: [saved] })
  saved.values[0].value = '#000000'
  expect(history.doc.styleThemes![0].values[0].value).toBe('#20242D')
  const plan = previewTheme(tokens, 'dark', tokenUsage(doc))
  expect(plan.count).toBe(2)
  expect(plan.changes).toHaveLength(4)
  expect(plan.changes.every((change) => change.token.kind === 'color')).toBe(true)
  history.dispatch('home', { type: 'styleTokens', styleTokens: plan.next })
  const site = planDelivery({ ...makeProject('主题', 1, 'form'), design: history.doc }).site
  const exported: DesignDoc = JSON.parse(JSON.stringify(site.design))
  validateDesign(exported)
  const projected = projectStyles(exported.pages[0].nodes, sourcesFor(exported).tokens)
  expect(projected[0]).toMatchObject({ style: { color: '#F4F6FB', weight: 600 }, mobile: heading.mobile })
  history.undo()
  expect(history.doc.styleTokens).toEqual(tokens)
  history.redo()
  expect(history.doc.styleTokens).toEqual(plan.next)
  expect(previewTheme(plan.next, exported.styleThemes![0], tokenUsage(exported)).next).toEqual(tokens)
  history.undo()
  history.undo()
  expect(history.doc).toBe(doc)
})

it('按 ID 恢复已改名的值，保留后加令牌，删除同步移除失效快照并可撤销', () => {
  const doc = initial()
  const tokens = doc.styleTokens!
  const margin = tokens.find((item) => item.kind === 'margin')!
  const theme = captureTheme('紧凑', [margin])
  const history = createHistory({ ...doc, styleThemes: [theme] })
  const changed: StyleToken[] = [{ id: margin.id, kind: 'margin', value: 0, name: '改名' }, tokens[0]]
  history.dispatch('home', { type: 'styleTokens', styleTokens: changed })
  const restored = previewTheme(changed, theme, tokenUsage(doc))
  expect(restored.next).toEqual([{ ...margin, name: '改名' }, tokens[0]])
  history.dispatch('home', { type: 'styleTokens', styleTokens: changed.slice(1) })
  expect(history.doc.styleThemes).toBeUndefined()
  history.undo()
  expect(history.doc.styleThemes).toEqual([theme])
})

it('旧稿可读，拒绝重复、悬空、非法值、未知字段及超限主题，错误命令不入栈', () => {
  const doc = initial()
  validateDesign({ ...doc, schemaVersion: 1 })
  const history = createHistory(doc)
  const theme = captureTheme('白天', doc.styleTokens!)
  const entry = theme.values[0]
  for (const styleThemes of [
    null, [{}], [{ ...theme, name: ' ' }], [{ ...theme, values: [] }],
    [theme, { ...theme, name: ' 白天' }], [{ ...theme, css: 'url(x)' }],
    ...[[entry, entry], [{ tokenId: '无', value: 1 }], [{ ...entry, value: 'var(--a)' }], [{ ...entry, x: 1 }]]
      .map((values) => [{ ...theme, values }]),
    Array.from({ length: 9 }, (_, i) => ({ ...theme, name: String(i) })),
  ]) {
    expect(() => validateDesign({ ...doc, styleThemes })).toThrow()
    expect(() => history.dispatch('home', { type: 'styleThemes', styleThemes: styleThemes as typeof theme[] })).toThrow()
  }
  expect(history.canUndo).toBe(false)
  const updated = applyCommand(doc, 'home', { type: 'batch', commands: [{ type: 'styleThemes', styleThemes: [theme] }] })
  expect(updated.styleThemes).toEqual([theme])
})

it('全部绑定字段按类型投影，字体只接受内置选项，字重、外距和行高拒绝越界', () => {
  const doc = initial()
  const node = doc.pages[0].nodes[0]
  node.tokenRefs = (Object.keys(tokenKinds) as TokenField[]).map((field) => ({
    field, tokenId: doc.styleTokens!.find((token) => token.kind === tokenKinds[field])!.id,
  }))
  validateDesign(doc)
  const [projected] = projectStyles([node], sourcesFor(doc).tokens)
  expect(projected.style).toMatchObject({ marginTop: 12, radiusBottomRight: 8, fontFamily: 'sans', weight: 600, lineHeight: 1.6 })
  for (const { value } of fontFamilies) expect(validToken('fontFamily', value)).toBe(true)
  for (const [kind, value] of [['fontFamily', 'url(x)'], ['weight', 699], ['lineHeight', 3.1], ['margin', 0.1]])
    expect(validToken(kind, value)).toBe(false)
})
