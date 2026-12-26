// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { makeNode } from './engine'
import { auditLayout, type LayoutIssue } from './layoutAudit'
import { flowInspector, performanceFindings } from './layoutAuditQuality'
import { auditSummary } from './layoutAuditSummary'
import { previewRepair, previewRepairs } from './layoutRepair'
import type { DesignDoc, DesignNode, FlowStep } from './model'

afterEach(() => document.body.replaceChildren())

function setup(steps: FlowStep[], kind: 'button' | 'form' = 'button') {
  const target = { ...makeNode('section'), id: 'private-target', name: '私有容器' }
  const trigger: DesignNode = {
    ...makeNode(kind), id: 'private-source', name: '私有入口', steps,
    style: { blur: 20 }, mobile: { filterBlur: 16, padding: 7 },
  }
  const page = { id: 'private-page', name: '私有页面', nodes: [trigger, target] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  const viewport = document.createElement('div')
  const surface = document.createElement('div')
  const el = document.createElement('div')
  surface.className = 'yk-canvas-design'
  el.className = 'yk-canvas-node yk-canvas-' + kind
  el.dataset.nodeId = trigger.id
  surface.getBoundingClientRect = () => new DOMRect(0, 0, 180, 320)
  el.getBoundingClientRect = () => new DOMRect(0, 0, 150, 100)
  surface.append(el)
  viewport.append(surface)
  document.body.append(viewport)
  const check = () => auditLayout({ viewport, page, doc, zoom: 50, device: 'mobile' })!
  return { check, doc, page, trigger, target, el }
}

it('按逻辑面积和当前断点检查两个模糊层，独立预览且保留继承值', () => {
  const { check, doc, page, trigger, el } = setup([])
  const { performance } = check()
  expect(performance).toMatchObject([
    { kind: 'large-backdrop', width: 300, height: 200, radius: 20 },
    { kind: 'large-filter', radius: 16 },
  ])
  expect(previewRepair(doc, page, performance[1])?.command).toEqual({
    type: 'patch', id: trigger.id, patch: { mobile: { filterBlur: 8, padding: 7 } },
  })
  expect(trigger.mobile?.filterBlur).toBe(16)
  trigger.mobile!.filterBlur = 12
  expect(previewRepair(doc, page, performance[1])).toBeUndefined()
  trigger.locked = true
  expect(previewRepair(doc, page, performance[0])).toBeUndefined()
  el.getBoundingClientRect = () => new DOMRect(0, 0, 150, 99)
  expect(check().performance).toEqual([])
})

it('大图仅检查已加载、两轴都明显过量的素材，计入图片放大倍率', () => {
  const node = makeNode('image')
  const el = document.createElement('div')
  const image = document.createElement('img')
  image.className = 'yk-canvas-photo'
  el.append(image)
  let loaded = false
  Object.defineProperties(image, {
    complete: { get: () => loaded }, naturalWidth: { value: 3000 }, naturalHeight: { value: 2000 },
  })
  const check = (width = 600) => performanceFindings(node, 'mobile', el, { width, height: 400 })
  expect(check()).toEqual([])
  loaded = true
  expect(check()).toMatchObject([{ kind: 'oversized-image', naturalWidth: 3000 }])
  expect(check(1000)).toEqual([])
  node.mobile = { imageZoom: 200 }
  expect(check()).toEqual([])
})

it.each(['button', 'form'] as const)('%s：多步选择按原序删除，可与同层样式合并，不影响未选动作', kind => {
  const show = { action: 'show', target: 'private-target' } as const
  const steps: FlowStep[] = [
    show, show, show, { action: 'navigate', target: 'private-page' },
    { action: 'notice', target: '私有提示' }, { action: 'hide', target: 'private-target' },
  ]
  const { doc, page, check, trigger } = setup(steps, kind)
  const { flows, flowsChecked, performance } = check()
  expect(flowsChecked).toBe(1)
  expect(flows).toMatchObject([
    { kind: 'flow-repeat', step: 2, trigger: kind === 'button' ? 'click' : 'success' },
    { kind: 'flow-repeat', step: 3 },
    { kind: 'flow-after-jump', step: 5 },
    { kind: 'flow-after-jump', step: 6 },
  ])
  const preview = previewRepairs(doc, page, [flows[3], flows[1], performance[0], flows[0]])!
  expect(preview.draft.pages[0].nodes[0]).toMatchObject({
    steps: [show, steps[3], steps[4]], mobile: { blur: 8, filterBlur: 16, padding: 7 },
  })
  expect(trigger.steps).toHaveLength(6)
  expect(previewRepairs(doc, page, [flows[0], flows[0]])).toBeUndefined()
  steps[3].condition = { state: 'hidden', sectionId: 'private-target' }
  expect(previewRepair(doc, page, flows[2])).toBeUndefined()
  trigger.locked = true
  expect(previewRepair(doc, page, flows[0])).toBeUndefined()
})

it('隐藏目标、条件矛盾、空刷新与失联引用仅建议，不修复条件动作或禁用入口', () => {
  const target = 'private-target'
  const { check, trigger, page, doc } = setup([
    { action: 'hide', target }, { action: 'scroll', target },
    { action: 'notice', target: '私有提示', condition: { state: 'visible', sectionId: target } },
    { action: 'refresh', target }, { action: 'navigate', target: 'gone' },
  ])
  expect(check().flows.map(item => item.kind)).toEqual(['flow-scroll', 'flow-condition', 'flow-refresh', 'flow-target'])
  for (const issue of check().flows) expect(previewRepair(doc, page, issue)).toBeUndefined()
  trigger.steps = [
    { action: 'hide', target },
    { action: 'hide', target, condition: { state: 'hidden', sectionId: target } },
  ]
  expect(previewRepair(doc, page, check().flows[0])).toBeUndefined()
  trigger.mobile!.buttonMode = 'disabled'
  expect(check()).toMatchObject({ flows: [], flowsChecked: 0 })
})

it('条件跳转后仍可执行，连续切换与刷新嵌套公开数据不视为冗余', () => {
  const id = 'private-target'
  const { trigger, target } = setup([
    { action: 'navigate', target: 'private-page', condition: { state: 'visible', sectionId: id } },
    { action: 'toggle', target: id }, { action: 'toggle', target: id },
    { action: 'refresh', target: id }, { action: 'refresh', target: id },
  ])
  const widget = makeNode('widget')
  widget.widget = { kind: 'table', items: [], dataset: {
    feed: 'private-feed', label: 'name', value: 'total', pageSize: 10, searchable: true, sortable: true,
  } }
  target.children = [{ ...makeNode('section'), children: [widget] }]
  expect(flowInspector([target, trigger], 'mobile')(trigger)).toEqual([])
})

it('摘要只重建匿名证据，不复用图层名、条件原因、关联标签、自由建议或动作目标', () => {
  const target = 'private-target'
  const { check } = setup([
    { action: 'hide', target }, { action: 'scroll', target },
    { action: 'navigate', target: 'private-page' }, { action: 'notice', target: '私有提示' },
  ])
  const { issues, flows } = check()
  expect(flows[0].detail).toContain('私有容器')
  const overlap: LayoutIssue = {
    kind: 'overlap', device: 'mobile', id: target, label: '私有名称',
    detail: '与「私有电话」重叠', suggestion: 'https://private.example',
  }
  const text = auditSummary([...issues, ...Array(100).fill(overlap)], 'mobile', 360)
  expect(text).toContain('移动端 · 360 px')
  expect(text).toContain('L1（按钮点击 · 第 4 步提示）')
  expect(text).toContain('300 × 200 px')
  expect(text).toContain('疑似重叠 × 100：L2')
  expect(text).toContain('另有 97 项')
  expect(text).not.toMatch(/私有|private|https/)
  expect(auditSummary([], 'desktop', 1440)).toBe('')
})
