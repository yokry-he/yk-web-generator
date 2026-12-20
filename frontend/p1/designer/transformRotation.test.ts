// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { planDelivery } from '../delivery/manifest'
import { makeProject } from '../studio'
import { deviceStyle, nodeStyle } from './canvasStyle'
import { createHistory, validateDesign } from './engine'
import { instanceLayout, makeInstance, projectInstance } from './instances'
import type { DesignDoc, DesignNode, NodeStyle } from './model'
import { measureTransform, transform, type TransformFrame } from './transform'
import { rotateVector, rotationAngle, rotationCenter } from './transformRotation'
import TransformControls from './TransformControls.vue'

const node: DesignNode = {
  id: 'title', kind: 'heading', text: '标题', children: [],
  style: { rotation: -22.5, originX: 25, originY: 0, aspectRatio: 1.5, lockAspect: true, resizeAnchor: 'center' },
  tablet: { rotation: 0, aspectRatio: 0, lockAspect: false, resizeAnchor: 'auto' },
}
const page = { id: 'home', name: '首页', nodes: [node] }
const doc: DesignDoc = { schemaVersion: 2, pages: [page] }

describe('图层旋转和缩放约束', () => {
  it.each(['style', 'tablet', 'mobile'])('%s 只接受有限数值、合法锚点和布尔锁定', (key) => {
    for (const invalid of [{ rotation: '20deg' }, { rotation: NaN }, { rotation: 361 }, { originX: -1 }, { originY: 101 },
      { lockAspect: 1 }, { resizeAnchor: 'left top' }, { aspectRatio: 0.001 }, { aspectRatio: 101 }]) {
      expect(() => validateDesign({ ...doc, pages: [{ ...page, nodes: [{ ...node, [key]: invalid }] }] })).toThrow()
    }
  })
  it('交付保留覆盖，源旋转只投影到外壳，断点能取消旋转和首选比例', () => {
    const source = makeProject('旋转', 1, 'form')
    source.design = doc
    expect(planDelivery(source).site.design.pages).toEqual([page])
    const instance = makeInstance(node)
    const outer = instanceLayout(instance, node, 'desktop')
    expect(nodeStyle(instance, outer)).toMatchObject({ rotate: '-22.5deg', transformOrigin: '25% 0%', aspectRatio: '1.5' })
    expect(projectInstance(instance, node).page.nodes[0].style).toEqual({})
    expect(nodeStyle(node, deviceStyle(node, 'tablet')).rotate).toBeUndefined()
    expect(nodeStyle(node, deviceStyle(node, 'tablet')).aspectRatio).toBeUndefined()
  })
  it('旋转中心的稀疏覆盖和恢复可独立撤销', async () => {
    const panel = mount(TransformControls, { props: { page, node, device: 'mobile', values: node.style } })
    const field = panel.get('input[aria-label="旋转中心 Y"]')
    await field.setValue('60')
    await field.trigger('keydown', { key: 'Enter' })
    const mobile = panel.emitted<[NodeStyle]>('change')![0][0]
    expect(mobile).toEqual({ originY: 60 })
    await panel.setProps({ local: mobile, values: { ...node.style, ...mobile } })
    await panel.get('[aria-label="恢复默认或继承：旋转中心 Y"]').trigger('click')
    expect(panel.emitted('change')?.at(-1)?.[0]).toEqual({})
    panel.unmount()
    const history = createHistory(doc)
    history.dispatch('home', { type: 'patch', id: node.id, patch: { mobile } })
    expect(history.doc.pages[0].nodes[0].mobile).toEqual(mobile)
    history.undo()
    expect(history.doc).toBe(doc)
  })
  it('常规近线吸附，Shift 强制 15 度，Alt 暂停，点击不跳角', () => {
    const turn = (angle: number, snap = true, shift = false, alt = false) => {
      const point = rotateVector(80, 0, angle)
      return rotationAngle(0, 80, 0, point.x, point.y, snap, shift, alt)
    }
    expect(turn(43)).toBe(45)
    expect(turn(-43, false)).toBe(-43)
    expect(turn(39, false, true)).toBe(45)
    expect(turn(43, true, true, true)).toBe(43)
    expect(rotationAngle(31, 0, -10, 0, -10, true, false, false)).toBe(31)
  })
  it('嵌套旋转在 50% 缩放下恢复布局盒和非中心轴心', () => {
    const sheet = document.createElement('div')
    const parent = document.createElement('div')
    const child = document.createElement('div')
    sheet.append(parent)
    parent.append(child)
    document.body.append(sheet)
    parent.style.cssText = 'width:200px;height:100px;rotate:90deg;transform-origin:0% 0%'
    child.style.cssText = 'width:40px;height:20px;rotate:-90deg;transform-origin:0% 0%'
    sheet.getBoundingClientRect = () => new DOMRect(0, 0, 300, 300)
    parent.getBoundingClientRect = () => new DOMRect(50, 10, 50, 100)
    child.getBoundingClientRect = () => new DOMRect(90, 30, 20, 10)
    const frame = measureTransform(sheet, child, 50, false)!
    sheet.remove()
    expect(frame.box.left).toBeCloseTo(240)
    expect(frame.box.top).toBeCloseTo(40)
    const center = rotationCenter(frame.box, { originX: 0, originY: 0 }, frame.space)
    expect(center.x).toBeCloseTo(180)
    expect(center.y).toBeCloseTo(60)
  })
  it('等比、九点锚定与偏心旋转一起生效；坐标受限时不翻转', () => {
    const frame: TransformFrame = {
      parent: { left: 0, top: 0, width: 400, height: 300 }, widthBase: 400,
      box: { left: 100, top: 100, width: 100, height: 50 }, positioned: true, free: true,
      lockAspect: true, resizeAnchor: 'center', rotation: 90, originX: 0, originY: 0,
    }
    expect(transform(frame, 'width', 10, 0, 0).changes).toEqual({ width: 30, minHeight: 60, freeX: 105, freeY: 90 })
    expect(transform({ ...frame, resizeAnchor: 'right' }, 'width', 50, 0, 0).changes).toEqual({})
    expect(transform(frame, 'width', 500, 0, 0).changes).toEqual({ width: 65, minHeight: 130, freeX: 140, freeY: 20 })
  })
})
