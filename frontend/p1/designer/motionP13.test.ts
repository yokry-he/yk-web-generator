import { describe, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import { makeInstance } from './instances'
import type { DesignDoc, DesignNode } from './model'
import { staggerPlan } from './motionStagger'
import { snapFrame } from './motionSnap'

const clip = { delay: 30, duration: 400, easing: 'linear', effect: 'float' } as const
const track = { start: 135, clip }
const nodes = Array.from({ length: 5 }, () => makeNode('heading'))
const design = (items: DesignNode[]): DesignDoc => ({
  schemaVersion: 2, pages: [{ id: 'p', name: '主页', nodes: items }],
})

describe('关键帧网格', () => {
  it('绝对时间换算为段内值，峰值成倍调整', () => {
    expect(snapFrame(track, 'delay', 42, 50).value).toBe(45)
    expect(snapFrame(track, 'duration', 410, 50).value).toBe(415)
    expect(snapFrame(track, 'peak', 410, 50).value).toBe(430)
  })
  it('优先播放头，非法刻度不吸附，保持边界', () => {
    expect(snapFrame(track, 'duration', 408, 50, 405, 5)).toEqual({ value: 405, snapped: '播放头' })
    expect(snapFrame(track, 'delay', -12, 50)).toEqual({ value: 0, snapped: '' })
    expect(snapFrame(track, 'peak', 20, 0).value).toBe(80)
  })
})

describe('错峰入场', () => {
  it('按图层序列对称安排，偶数层保留双中心', () => {
    expect(staggerPlan(nodes, 'out', 10, 50)?.rows.map(r => r.delay)).toEqual([110,60,10,60,110])
    expect(staggerPlan(nodes.slice(1), 'in', 10, 50)?.rows.map(r => r.delay)).toEqual([10,60,60,10])
    expect(staggerPlan(nodes, 'reverse', 0, 500)?.total).toBe(2400)
  })
  it('拒绝越界、重复图层、锁定与关联实例', () => {
    for (const gap of [501, NaN, 1.5, -1]) expect(staggerPlan(nodes, 'forward', 0, gap)).toBeUndefined()
    for (const node of [nodes[0], { ...nodes[1], locked: true }, makeInstance({ ...nodes[1], reusable: true })])
      expect(staggerPlan([nodes[0], node], 'forward', 0, 50)).toBeUndefined()
  })
  it('独立保留后段、曲线与过渡，同值不写，整组撤销重做', () => {
    const first: DesignNode = { ...nodes[0], motion: {
      trigger: 'scroll', clips: [{ ...clip, curve: [0,0,1,1] }, clip],
      transition: { effect: 'grow', duration: 150, easing: 'linear' },
    } }
    const items = [first, nodes[1]]
    const history = createHistory(design(items))
    const before = history.doc
    const plan = staggerPlan(items, 'forward', 0, 125)!
    expect(plan.converted).toBe(1)
    expect(plan.added).toBe(1)
    history.dispatch('p', plan.command!)
    const after = history.doc
    const saved = after.pages[0].nodes
    expect(saved[0].motion).toEqual({ ...first.motion, trigger: 'enter',
      clips: [{ ...first.motion!.clips[0], delay: 0 }, clip] })
    expect(saved[1].motion?.clips[0].delay).toBe(125)
    expect(staggerPlan(saved, 'forward', 0, 125)?.command).toBeUndefined()
    history.undo()
    expect(history.doc).toBe(before)
    history.redo()
    expect(history.doc).toBe(after)
  })
})
