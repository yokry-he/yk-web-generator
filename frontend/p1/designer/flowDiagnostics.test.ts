import { expect, it } from 'vitest'
import { diagnoseFlow, flowSections } from './flowDiagnostics'
import type { DesignNode, FlowStep } from './model'

function section(id: string, hidden = false, children: DesignNode[] = []): DesignNode {
  return { id, kind: 'section', text: id, children, hidden, style: {} }
}

const sections = flowSections([section('外层', false, [section('详情')]), section('菜单', true)])
const show: FlowStep = { action: 'show', target: '详情' }
const hide: FlowStep = { action: 'hide', target: '外层' }
const scroll: FlowStep = { action: 'scroll', target: '详情' }
const jump: FlowStep = { action: 'navigate', target: 'home' }
const visible = { sectionId: '详情', state: 'visible' } as const
const hidden = { sectionId: '详情', state: 'hidden' } as const
const check = (...steps: FlowStep[]) => diagnoseFlow(steps, sections).map(issue => issue?.title)

it('确定跳转才截断流程，条件跳转未必命中，空目标不终止', () => {
  expect(check({ ...jump, condition: visible }, show)).toEqual([undefined, undefined])
  expect(check({ ...jump, target: '' }, show)).toEqual([undefined, undefined])
  expect(check(jump, show, hide)).toEqual([undefined, '跳转后不执行', '跳转后不执行'])
  expect(check(hide, { ...jump, condition: hidden }, show)).toEqual([undefined, undefined, '跳转后不执行'])
})

it('按最新的自身开关和祖先显隐分别判断条件、冗余和滚动', () => {
  const issues = diagnoseFlow([hide, show, { ...jump, condition: visible }, scroll, show], sections)
  expect(issues.map(issue => issue?.title)).toEqual([undefined, undefined, '条件不成立', '目标不可见', '重复显示'])
  expect(issues[2]?.reason).toContain('第 1 步')
  expect(issues[3]?.reason).toContain('外层')
  expect(check(show, { ...jump, condition: hidden })).toEqual([undefined, undefined])
  expect(check({ ...show, target: '外层' }, show, { ...jump, condition: hidden })[2]).toBe('条件不成立')
  expect(check({ ...show, condition: visible }, { ...scroll, condition: hidden })).toEqual(['重复显示', '目标不可见'])
  expect(check({ action: 'hide', target: '详情', condition: hidden })).toEqual([undefined])
})

it('条件写入和切换不能沿用旧状态，未命中的步骤不写入，重复提示有独立副作用', () => {
  const toggle: FlowStep = { action: 'toggle', target: '外层' }
  const notice: FlowStep = { action: 'notice', target: '完成' }
  expect(check(hide, { ...toggle, condition: { sectionId: '菜单', state: 'visible' } }, scroll)[2]).toBeUndefined()
  expect(check(hide, toggle, scroll, notice, notice).filter(Boolean)).toEqual([])
  expect(check(hide, { ...toggle, condition: visible }, hide)).toEqual([undefined, '条件不成立', '重复隐藏'])
})

it('初始隐藏不是运行时必然隐藏，显式显示、可见性保护或未知写入后不提示初始风险', () => {
  const menu = { ...scroll, target: '菜单' }
  expect(check(menu)).toEqual(['初始隐藏'])
  expect(check({ ...menu, condition: { sectionId: '菜单', state: 'visible' } })).toEqual([undefined])
  expect(check({ ...show, target: '菜单' }, menu).filter(Boolean)).toEqual([])
  expect(check({ ...show, target: '菜单', condition: visible }, menu).filter(Boolean)).toEqual([])
  expect(check({ ...scroll, target: '未知' })).toEqual([undefined])
})

it('待滚动只在流程结束后定位，考虑跳转取消、最后一次有效滚动和最终显隐', () => {
  const open = { ...show, target: '外层' }
  expect(check(scroll, jump)[0]).toBe('滚动取消')
  expect(check(scroll, hide)[0]).toBe('滚动取消')
  expect(check(scroll, hide, open).filter(Boolean)).toEqual([])
  expect(check(scroll, open, { ...scroll, target: '外层' })[0]).toBe('滚动被替代')
  expect(check(scroll, { ...jump, condition: visible })[0]).toBeUndefined()
  expect(check(scroll, { ...scroll, target: '菜单' })[0]).toBeUndefined()
})

it('草稿中间有缺项时不推测最终可见性，前面已确定的跳转截断仍然有效', () => {
  const drafts: FlowStep[] = [scroll, hide, { action: 'notice', target: '' }, { ...show, target: '外层' }]
  expect(diagnoseFlow(drafts, sections, 2).filter(Boolean)).toEqual([])
  expect(diagnoseFlow([jump, drafts[2], show], sections, 1)[2]?.title).toBe('跳转后不执行')
})
