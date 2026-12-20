import { describe, expect, it } from 'vitest'
import { createHistory, makeNode, validateDesign } from './engine'
import { makeInstance } from './instances'
import type { DesignDoc, DesignNode } from './model'
import { timeline, type NodeMotion } from './motion'

const clip = { effect: 'rise', duration: 400, delay: 50, easing: 'ease-out' } as const
const transition = { effect: 'lift', duration: 180, easing: 'linear' } as const
const motion: NodeMotion = { trigger: 'scroll', clips: [clip], transition }
const node = { ...makeNode('button'), reusable: true }
const design = (...nodes: DesignNode[]): DesignDoc => ({
  schemaVersion: 2,
  pages: [{ id: 'p', name: '首页', nodes }],
})

describe('动效契约', () => {
  it('兼容两版文档，允许独立的状态过渡，时间轴按片段累计等待与时长', () => {
    for (const trigger of ['enter', 'scroll', 'reenter', 'hover', 'click'] as const) {
      validateDesign({ ...design({ ...node, motion: { ...motion, trigger } }), schemaVersion: 1 })
    }
    validateDesign(design(node, { ...makeNode('heading'), motion: { trigger: 'enter', clips: [], transition } }))
    validateDesign(design({ ...node, motion: { ...motion, clips: Array(8).fill(clip) } }))
    expect(timeline([clip, { ...clip, delay: 100 }])).toMatchObject({
      total: 950,
      tracks: [{ start: 50, end: 450 }, { start: 550, end: 950 }],
    })
  })

  it('拒绝未知字段、脚本、非法时间、损坏数组、实例覆盖和非按钮点按', () => {
    const invalid = [
      null, {}, [], { ...motion, extra: 1 }, { ...motion, trigger: 'load' },
      { ...motion, clips: [] }, { ...motion, clips: Array(9).fill(clip) },
      { ...motion, clips: new Array(1) }, { ...motion, clips: null },
      ...[null, {}, { ...transition, effect: 'rise' }, { ...transition, duration: 1001 },
        { ...transition, delay: 10 }].map((transition) => ({ ...motion, transition })),
      ...[null, {}, { ...clip, easing: 'constructor' }, { ...clip, effect: 'url(x)' }, { ...clip, id: 1 },
        ...[-1, 0, 79, 3001, 90.1, NaN, Infinity, '100'].map((duration) => ({ ...clip, duration })),
        ...[-1, 5.5, 2001, null, undefined].map((delay) => ({ ...clip, delay })),
      ].map((item) => ({ ...motion, clips: [item] })),
    ]
    for (const value of invalid) {
      expect(() => validateDesign(design({ ...node, motion: value as NodeMotion }))).toThrow()
    }
    expect(() => validateDesign(design(node, { ...makeInstance(node), motion }))).toThrow()
    expect(() => validateDesign(design({ ...makeNode('text'), motion: { ...motion, trigger: 'click' } }))).toThrow()
  })

  it('补丁、复制和撤销使用独立快照，同值不写历史，清空后没有残留键', () => {
    const history = createHistory(design(node))
    const change = structuredClone(motion)
    const patch = (motion?: NodeMotion) => history.dispatch('p', { type: 'patch', id: node.id, patch: { motion } })
    patch(change)
    const saved = history.doc
    change.clips[0].delay = 0
    change.transition!.duration = 300
    expect(saved.pages[0].nodes[0].motion).toEqual(motion)
    patch(motion)
    expect(history.doc).toBe(saved)
    expect(() => patch({ ...motion, clips: [{ ...clip, duration: -1 }] })).toThrow()
    expect(history.doc).toBe(saved)
    history.dispatch('p', { type: 'duplicate', id: node.id })
    const [first, second] = history.doc.pages[0].nodes
    expect(second.motion).toEqual(first.motion)
    expect(second.motion?.clips[0]).not.toBe(first.motion?.clips[0])
    expect(second.motion?.transition).not.toBe(first.motion?.transition)
    history.undo()
    patch()
    expect(history.doc.pages[0].nodes[0]).not.toHaveProperty('motion')
    history.undo()
    expect(history.doc).toBe(saved)
    history.undo()
    expect(history.doc.pages[0].nodes[0].motion).toBeUndefined()
  })

  it('锁定祖先阻止动效写入，连续调整同一片段只撤销一次', () => {
    const parent = { ...makeNode('section'), locked: true, children: [node] }
    const locked = createHistory(design(parent))
    const command = { type: 'patch', id: node.id, patch: { motion } } as const
    expect(() => locked.dispatch('p', command)).toThrow(/锁/)
    expect(locked.canUndo).toBe(false)
    const history = createHistory(design({ ...node, motion }))
    const initial = history.doc
    for (const duration of [450, 500, 600]) {
      const next = { ...motion, clips: [{ ...clip, duration }] }
      history.dispatch('p', { ...command, patch: { motion: next } }, 'motion:0:duration')
    }
    expect(history.doc.pages[0].nodes[0].motion?.clips[0].duration).toBe(600)
    history.undo()
    expect(history.doc).toBe(initial)
  })
})
