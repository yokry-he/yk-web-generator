import { describe, expect, it } from 'vitest'
import type { DesignNode } from './model'
import { nudge } from './nudge'

function layer(id: string, x: number, y: number): DesignNode {
  return { id, kind: 'text', text: id, children: [], style: { position: 'absolute', x, y, width: 25 } }
}

function selection(...nodes: DesignNode[]) {
  return { nodes, device: 'tablet' as const, widthBase: 400, sources: new Map<string, DesignNode>() }
}

describe('画布选区微移命令', () => {
  it.each([
    ['x', -10, 0, 99],
    ['x', 10, 1, 100],
    ['y', -10, 0, 3194],
    ['y', 10, 6, 3200],
  ] as const)('沿 %s 移动 %i 逻辑像素，取整组到坐标边界的最小余量', (axis, step, a, b) => {
    const props = selection(layer('a', 0.25, 2), layer('b', 99.25, 3196))
    const original = structuredClone(props.nodes)
    expect(nudge(props, axis, step)).toEqual({
      type: 'batch',
      commands: [
        { type: 'patch', id: 'a', patch: { tablet: { [axis]: a } } },
        { type: 'patch', id: 'b', patch: { tablet: { [axis]: b } } },
      ],
    })
    expect(props.nodes).toEqual(original)
  })

  it('按当前断点定位，缺省坐标为零；只改目标轴，不固化其他继承样式', () => {
    const node = layer('a', 50, 25)
    node.style = { position: 'flow', width: 40, y: 20 }
    node.tablet = { position: 'absolute', padding: 8 }
    node.mobile = { x: 75 }
    const props = selection(node)
    expect(nudge(props, 'x', 1)).toEqual({
      type: 'patch',
      id: 'a',
      patch: { tablet: { ...node.tablet, x: 0.25 } },
    })
    expect(nudge(props, 'x', -1)).toBeNull()
    expect(nudge({ ...props, device: 'mobile' }, 'x', 1)).toBeUndefined()
  })

  it('实例单选写局部坐标，与源同选时继承的轴只随源移动，本地轴独立移动', () => {
    const source = { ...layer('源', 20, 20), reusable: true, tablet: { x: 30 } }
    const instance: DesignNode = {
      id: '实例',
      sourceId: source.id,
      kind: 'instance',
      children: [],
      text: '',
      style: { y: 40 },
    }
    const props = selection(instance)
    expect(nudge(props, 'x', 1)).toBeUndefined()
    props.sources.set(source.id, source)
    expect(nudge(props, 'x', 1)).toEqual({ type: 'patch', id: '实例', patch: { tablet: { x: 30.25 } } })
    props.nodes.push(source)
    expect(nudge(props, 'x', 1)).toEqual({
      type: 'batch',
      commands: [{ type: 'patch', id: '源', patch: { tablet: { x: 30.25 } } }],
    })
    expect(nudge(props, 'y', 10)).toEqual({
      type: 'batch',
      commands: [
        { type: 'patch', id: '实例', patch: { tablet: { y: 50 } } },
        { type: 'patch', id: '源', patch: { tablet: { x: 30, y: 30 } } },
      ],
    })
  })

  it('锁定、流式、选区无效或测量失败不产生部分命令；触边不产生空历史', () => {
    const a = layer('a', 20, 20)
    const b = layer('b', 100, 0)
    for (const props of [
      selection(),
      selection(a, a),
      selection(a, { ...b, locked: true }),
      selection(a, { ...b, tablet: { position: 'flow' } }),
      ...[0, -1, NaN, Infinity].map((widthBase) => ({ ...selection(a, b), widthBase })),
    ]) {
      expect(nudge(props, 'x', 1)).toBeUndefined()
    }
    expect(nudge(selection(a, b), 'x', 1)).toBeNull()
    expect(nudge(selection(a, b), 'y', -1)).toBeNull()
  })
})
