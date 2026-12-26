// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { adviceTargets, readAdvice } from './auditAdvice'
import { createHistory } from './engine'
import { auditLayout, type LayoutIssue } from './layoutAudit'
import { auditReferences, auditSummary } from './layoutAuditSummary'
import { previewRepair, previewRepairs } from './layoutRepair'
import type { DesignDoc, DesignNode } from './model'

afterEach(() => document.body.replaceChildren())

function setup() {
  const body: DesignNode = { id: 'private-copy', kind: 'text', text: '内部正文', children: [],
    style: { fontSize: 16, lineHeight: 1.1 }, mobile: { radius: 8 } }
  const child: DesignNode = { id: 'child', kind: 'text', text: '内容', style: {}, children: [] }
  const row: DesignNode = { id: 'private-row', kind: 'section', text: '内部容器', children: [body, child],
    style: { direction: 'row', gap: 12 }, tablet: { gap: 8 } }
  const page = { id: 'home', name: '首页', nodes: [row] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  const viewport = document.createElement('div')
  document.body.append(viewport)
  function box(parent: HTMLElement, kind: string, id: string, left: number, width: number) {
    const el = document.createElement('div')
    el.className = 'yk-canvas-node yk-canvas-' + kind
    el.dataset.nodeId = id
    el.getBoundingClientRect = () => new DOMRect(left / 2, 0, width / 2, 40)
    parent.append(el)
    return el
  }
  const surface = box(viewport, 'design', '', 0, 320)
  const section = box(surface, 'section', row.id, 0, 320)
  section.dataset.flow = 'row'
  section.style.cssText = 'display:flex;flex-wrap:nowrap;column-gap:12px'
  Object.defineProperties(section, { clientWidth: { value: 320 }, scrollWidth: { value: 372 } })
  const copy = box(box(section, 'text', body.id, 0, 180), 'copy', '', 0, 180)
  copy.style.cssText = 'font-size:16px;line-height:17.6px'
  copy.textContent = body.text
  Object.defineProperty(copy, 'clientHeight', { value: 35, configurable: true })
  box(section, 'text', child.id, 192, 180)
  const check = (device: 'mobile' | 'desktop' = 'mobile') => auditLayout({ viewport, doc, page, zoom: 50, device })!
  return { doc, page, row, body, child, check, section, copy }
}

it('按实测横向溢出和多行行高生成移动端补丁，预览不写入，整批可撤销重做', () => {
  const { check, row, body, doc, page, section, copy } = setup()
  const result = check()
  expect(result.accessibility.map(item => item.kind)).toEqual(['tight-lines'])
  const issues = result.issues.filter(item => item.kind === 'mobile-row' || item.kind === 'tight-lines')
  expect(issues).toMatchObject([{ id: row.id, rowOverflow: 52 }, { id: body.id, lineHeight: 1.1 }])
  const summary = auditSummary(issues, 'mobile', 320)
  expect(summary).not.toMatch(/内部|private/)
  expect(summary).toContain('横向溢出 52 px')
  const history = createHistory(doc)
  const { command, draft } = previewRepairs(doc, page, issues)!
  expect(history.canUndo).toBe(false)
  expect(row.mobile).toBeUndefined()
  expect(body.mobile).toEqual({ radius: 8 })
  history.dispatch(page.id, command)
  expect(history.doc).toEqual(draft)
  expect(draft.pages[0].nodes[0]).toMatchObject({ mobile: { wrap: true }, tablet: { gap: 8 },
    children: [{ mobile: { radius: 8, lineHeight: 1.5 }, style: { lineHeight: 1.1 } }, {}] })
  history.undo()
  expect(history.doc).toBe(doc)
  expect(history.canUndo).toBe(false)
  history.redo()
  expect(history.doc).toEqual(draft)
  expect(check('desktop').layout.some(i => i.kind === 'mobile-row')).toBe(false)
  section.dataset.flow = 'column'
  Object.defineProperty(copy, 'clientHeight', { value: 18 })
  expect(check().issues.some(i => i.kind === 'mobile-row' || i.kind === 'tight-lines')).toBe(false)
})

it('排除已换行、受限高度、锁定子树、令牌和局部文字样式，不部分应用', () => {
  const { check, row, body, child, doc, page } = setup()
  const { issues, accessibility } = check()
  const wrap = issues.find(i => i.kind === 'mobile-row')!
  const lines = accessibility[0]
  const both = () => previewRepairs(doc, page, [wrap, lines])
  child.locked = true
  expect(both()).toBeUndefined()
  child.locked = false
  row.mobile = { wrap: true }
  expect(previewRepair(doc, page, wrap)).toBeUndefined()
  row.mobile = { heightMode: 'fixed', heightPx: 80 }
  for (const issue of [wrap, lines]) expect(previewRepair(doc, page, issue)).toBeUndefined()
  delete row.mobile
  body.tokenRefs = [{ field: 'lineHeight', tokenId: 'reading' }]
  expect(both()).toBeUndefined()
  delete body.tokenRefs
  body.textRuns = [{ start: 0, end: 1, style: { weight: 700 } }]
  expect(both()).toBeUndefined()
})

it('仅映射本组前三个示例；同层未交接项、链接、流程及只读建议不进入勾选', () => {
  const { check } = setup()
  const lines = check().accessibility[0]
  const issues: LayoutIssue[] = [
    ...['a', 'b', 'c', lines.id].map(id => ({ ...lines, id })),
    { ...lines, kind: 'empty-link' },
    { ...lines, kind: 'flow-repeat', step: 2, trigger: 'click', action: 'show' },
  ]
  const refs = auditReferences(issues)
  const targets = adviceTargets(issues, refs, new Set(issues))
  expect(targets.get('L4')).toEqual({ id: lines.id, label: lines.label, fixes: [] })
  expect(targets.get('L1')?.fixes[0]).toBe(issues[0])
  expect(adviceTargets(issues, refs, new Set()).get('L1')?.fixes).toEqual([])
  expect(adviceTargets([lines], refs, new Set([lines])).get('L4')?.fixes).toEqual([lines])
  expect(() => readAdvice('{"reviews":[{"key":"L1","advice":"修改","command":{}}]}', ['L1'])).toThrow()
})
