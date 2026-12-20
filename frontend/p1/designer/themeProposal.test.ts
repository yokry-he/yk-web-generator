import { describe, expect, it } from 'vitest'
import { projectStyles } from './designSystem'
import { createHistory, validateDesign } from './engine'
import { sourcesFor } from './instances'
import type { DesignDoc, DesignNode, StyleToken } from './model'
import { themeSession } from './themeProposal'
import { captureTheme } from './tokenThemes'

function text(id: string, changes: Partial<DesignNode> = {}): DesignNode {
  return { id, kind: 'text', text: '不发送原文', style: { color: '#445566' }, children: [], ...changes }
}
function section(children: DesignNode[], changes: Partial<DesignNode> = {}): DesignNode {
  return text('box', { kind: 'section', children, style: { radius: 6, gap: 8, padding: 20 }, ...changes })
}
function project(...nodes: DesignNode[]): DesignDoc {
  return { schemaVersion: 2, pages: [{ id: 'home', name: '保密首页', nodes }] }
}
const color: StyleToken = { id: 'secret-id', name: '内部色名', kind: 'color', value: '#112233' }
const linked = (id: string, changes = {}) => text(id, { tokenRefs: [{ field: 'color', tokenId: color.id }], ...changes })
function boundProject() {
  const doc = project(linked('first'))
  doc.pages.push({ id: 'other', name: '关于', nodes: [linked('next')] })
  doc.styleTokens = [color]
  doc.styleThemes = [captureTheme('原方案', doc.styleTokens)]
  return doc
}
const json = (key: string, value: unknown) => JSON.stringify({ tokens: [{ key, value }] })

describe('全站换肤', () => {
  it('未绑定项目先隔离预览，再按项绑定；投影生效、一次撤销与重做', () => {
    const body = text('body', { mobile: { fontSize: 12 }, tablet: { color: '#eeeeee' } })
    const doc = project(section([body, text('heading', { kind: 'heading' })]))
    const session = themeSession(doc, 'home')
    const review = session.review(session.preset('print'))
    const keys = ['ink', 'fontFamily', 'fontSize', 'gap', 'radius']
    expect(review.rows.map((row) => row.key)).toEqual(expect.arrayContaining(keys))
    const { command, draft, count, pages } = review.plan(doc, keys)
    validateDesign(draft)
    expect(command.type).toBe('batch')
    expect(doc.styleTokens).toBeUndefined()
    expect(body.tokenRefs).toBeUndefined()
    expect(draft.styleTokens).toHaveLength(5)
    expect(count).toBe(7)
    expect(pages.get('home')?.size).toBe(3)
    const [box] = projectStyles(draft.pages[0].nodes, sourcesFor(draft).tokens)
    expect(box.style).toMatchObject({ gap: 22, padding: 20, radius: 4 })
    expect(box.children[0].style).toMatchObject({ fontFamily: 'serif', fontSize: 18, color: '#422b25' })
    expect(box.children[0].mobile).toEqual(body.mobile)
    expect(box.children[0].tablet).toEqual(body.tablet)
    expect(box.children[1].style.fontSize).toBeUndefined()
    expect(draft.pages[0].nodes[0].children[0].style).toEqual(body.style)
    const history = createHistory(doc)
    history.dispatch('home', command)
    expect(history.doc).toEqual(draft)
    history.undo()
    expect(history.doc).toEqual(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toEqual(draft)
  })

  it('已有令牌跨页统计真实绑定，保留引用、原令牌标识、旧主题和未选项', () => {
    const doc = boundProject()
    const session = themeSession(doc, 'home')
    const review = session.review(session.preset('cobalt'))
    const row = review.rows.find((item) => item.key === 'T1')
    expect(row).toMatchObject({ before: color.value, count: 2, pageCount: 2, added: false })
    const { draft, command } = review.plan(doc, ['T1'])
    expect(command.type).toBe('styleTokens')
    expect(draft.styleTokens).toEqual([{ ...color, value: '#182545' }])
    expect(draft.pages).toEqual(doc.pages)
    expect(draft.styleThemes).toEqual(doc.styleThemes)
    expect(color.value).toBe('#112233')
    const combined = review.plan(doc, ['fontSize', 'T1']).draft
    expect(combined.pages[0].nodes[0].tokenRefs).toContainEqual({ field: 'color', tokenId: color.id })
    expect(combined.styleThemes).toEqual(doc.styleThemes)
    expect(() => session.review(json('ink', '#000000'))).toThrow('范围外')
  })

  it.each([{ locked: true }, { hidden: true }, { reusable: true }])('保护整棵子树和跨页共用的令牌 %j', (changes) => {
    const doc = boundProject()
    doc.pages[1].nodes = [section([linked('protected')], changes)]
    const session = themeSession(doc, 'other')
    expect(session.protectedCount).toBe(1)
    expect(session.size).toBe(0)
    expect(() => session.review(json('T1', '#123456'))).toThrow('范围外')
    expect(() => session.review(json('fontSize', 18))).toThrow('范围外')
  })

  it('锁定子层保护祖先的继承值，不阻止可用兄弟图层绑定', () => {
    const doc = project(section([text('a', { locked: true }), text('b')], {
      tokenRefs: [{ field: 'color', tokenId: color.id }],
    }))
    doc.styleTokens = [color]
    const session = themeSession(doc, 'home')
    expect(session.protectedCount).toBe(1)
    const review = session.review(session.preset('print'))
    expect(review.rows.map((r) => r.key)).toEqual(['ink', 'fontSize', 'fontFamily'])
    const [box] = review.plan(doc, ['ink']).draft.pages[0].nodes
    expect(box.children[0].tokenRefs).toBeUndefined()
    expect(box.children[1].tokenRefs).toHaveLength(1)
  })

  it('排除实例、局部格式、分边内距、分轴间距、分角圆角和复杂背景', () => {
    const doc = project(section([
      text('a', { textRuns: [{ start: 0, end: 1, style: { weight: 600 } }] }),
      text('b', { kind: 'instance', sourceId: 'source' }),
    ]), section([text('c'), text('d')], {
      id: 'cover', style: { rowGap: 4, paddingLeft: 5, radius: 10, radiusTopLeft: 2, backgroundImage: 'hero' },
    }))
    const session = themeSession(doc, 'home')
    const rows = session.review(session.preset('spring')).rows
    expect(rows.map((r) => r.key)).toEqual(['fontSize', 'fontFamily'])
    expect(rows.every((r) => r.count === 2)).toBe(true)
  })

  it('外发只含匿名表、类型、实际用途和要求，不包含图层、主题、真实编号或敏感输入', () => {
    const session = themeSession(boundProject(), 'home')
    const request = session.request('冷色调，T1 用深蓝色')
    expect(request).toContain('"tokens"')
    expect(request).toContain('冷色调')
    expect(request).not.toMatch(/保密首页|不发送原文|secret-id|内部色名|原方案|first|other/)
    for (const instruction of ['https://example.com', '密钥:12345', '13812345678', '蓝'.repeat(601)])
      expect(session.request(instruction)).toBe('')
  })

  it('拒绝过期预览、原地修改、空选择及未审阅或重复的键', () => {
    const doc = project(text('body'))
    const review = themeSession(doc, 'home').review(json('fontSize', 19))
    for (const keys of [[], ['ink'], ['fontSize', 'fontSize']]) expect(() => review.plan(doc, keys)).toThrow()
    expect(() => review.plan(structuredClone(doc), ['fontSize'])).toThrow('变化')
    doc.pages[0].nodes[0].locked = true
    expect(() => review.plan(doc, ['fontSize'])).toThrow('变化')
  })

  it('限制新增数量，解决 ID 和名称碰撞，不挤掉原令牌', () => {
    const doc = project(text('body'))
    doc.styleTokens = Array.from({ length: 63 }, (_, i) => ({
      ...color, id: i ? 'c' + i : 'theme-ink', name: i ? '颜色' + i : '标题与正文色',
    }))
    const session = themeSession(doc, 'home')
    expect(session.review(session.preset('spring')).rows).toHaveLength(1)
    const review = session.review('{"tokens":[{"key":"ink","value":"#123456"},{"key":"fontSize","value":20}]}')
    expect(() => review.plan(doc, ['ink', 'fontSize'])).toThrow('64')
    const draft = review.plan(doc, ['ink']).draft
    expect(draft.styleTokens?.at(-1)).toMatchObject({ id: 'theme-ink-2', name: '标题与正文色 2' })
    expect(themeSession(draft, 'home').capacity).toBe(0)
    expect(themeSession(draft, 'home').size).toBe(1)
  })

  it('拒绝非法结构、重复成员、未知键、任意 CSS、错误类型、越界和无效果结果', () => {
    const session = themeSession(boundProject(), 'home')
    for (const raw of [
      ' ', 'null', '[]', '{"tokens":[]}', '{"tokens":[],"pages":[]}', ' '.repeat(48001),
      '{"tokens":[{"key":"fontSize","key":"T1","value":"#abc123"}]}',
      '{"tokens":[{"key":"T1","value":"#abcdef","id":"secret-id"}]}',
      '{"tokens":[{"key":"T1","value":"#123456"},{"key":"T1","value":"#789abc"}]}',
      json('__proto__', 10), json('T1', color.value), json('secret-id', '#abcdef'),
      json('T1', 'url(/sample)'), json('fontSize', '18'), json('fontSize', 129), json('fontFamily', '外部字体'),
    ]) expect(() => session.review(raw)).toThrow()
  })
})
