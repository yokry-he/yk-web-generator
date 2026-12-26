import { canBatch } from './multiStyle'
import { copyMotion, motionRanges, sameMotion, timeline, type NodeMotion } from './motion'
import type { Command, DesignNode } from './model'

export const staggerOrders = [
  { value: 'forward', label: '图层正序' },
  { value: 'reverse', label: '图层倒序' },
  { value: 'out', label: '中心向外' },
  { value: 'in', label: '两侧向内' },
] as const
export type StaggerOrder = typeof staggerOrders[number]['value']

function rank(index: number, count: number, order: StaggerOrder) {
  const last = count - 1
  const edge = Math.min(index, last - index)
  switch (order) {
    case 'forward': return index
    case 'reverse': return last - index
    case 'out': return Math.floor(last / 2) - edge
    case 'in': return edge
  }
}

export function staggerLimit(count: number, order: StaggerOrder, start: number) {
  const steps = order === 'out' || order === 'in' ? Math.floor((count - 1) / 2) : count - 1
  return Math.floor((motionRanges.delay.max - start) / Math.max(1, steps))
}

// 用同一入场事件作时间原点。仅改首段延迟，保留各层独立的后续片段、曲线和状态过渡。
export function staggerPlan(nodes: DesignNode[], order: StaggerOrder, start: number, gap: number) {
  if (!canBatch(nodes) || nodes.some(node => node.kind === 'instance')) return
  if (![gap, start].every(ms => Number.isInteger(ms) && ms >= 0 && ms <= motionRanges.delay.max) ||
    gap > staggerLimit(nodes.length, order, start)) return
  const commands: Command[] = []
  let total = 0
  let converted = 0
  let added = 0
  const rows = nodes.map((node, i) => {
    const motion: NodeMotion = node.motion ? copyMotion(node.motion) : { trigger: 'enter', clips: [] }
    if (motion.trigger !== 'enter') converted++
    motion.trigger = 'enter'
    if (!motion.clips.length) {
      added++
      motion.clips.push({ effect: 'rise', duration: 400, delay: 0, easing: 'ease-out' })
    }
    const delay = start + rank(i, nodes.length, order) * gap
    motion.clips[0].delay = delay
    const sequence = timeline(motion.clips)
    total = Math.max(total, sequence.total)
    if (!sameMotion(node.motion, motion)) commands.push({ type: 'patch', id: node.id, patch: { motion } })
    return { node, motion, delay, ...sequence }
  })
  const command: Command | undefined = commands.length ? { type: 'batch', commands } : undefined
  return { rows, total, converted, added, command }
}
