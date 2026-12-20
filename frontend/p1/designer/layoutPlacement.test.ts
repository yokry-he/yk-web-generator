// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { planDelivery } from '../delivery/manifest'
import { makeProject } from '../studio'
import CanvasSurface from './CanvasSurface.vue'
import InspectorPanel from './InspectorPanel.vue'
import { nodeStyle } from './canvasStyle'
import { createHistory, makeNode, validateDesign } from './engine'
import { makeInstance } from './instances'
import { measureTransform, transform, transformPatch } from './transform'
import type { DesignDoc, DesignNode, Device, NodePatch } from './model'

enableAutoUnmount(afterEach)
const raw = readFileSync(resolve(import.meta.dirname, '../../../backend/internal/studioproject/testdata/layout.json'), 'utf8')

function fixture() {
  const board: DesignNode = JSON.parse(raw)
  const page = { id: 'page-1', name: '首页', nodes: [board] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  return { board, page, doc, item: board.children[0]! }
}

describe('专业布局的文档契约', () => {
  it.each(['style', 'tablet', 'mobile'] as const)('%s 拒绝非法坐标、开关和跨度', (key) => {
    const { doc, item } = fixture()
    for (const value of [
      { freeLayout: 1 }, { freeLayout: null }, { freeLayout: 'false' }, { freeX: -1 }, { freeX: 3200.01 },
      { freeX: NaN }, { freeY: '50px' }, { freeY: Infinity }, { freeY: -0.01 }, { rowSpan: 13 },
      { rowSpan: 1.1 }, { columnSpan: 0 }, { columnSpan: 7 }, { columnSpan: '2' },
    ]) {
      Object.assign(item, { [key]: value })
      expect(() => validateDesign(doc)).toThrow(/样式/)
    }
    item[key] = { freeLayout: false, freeX: 3200, freeY: 0, columnSpan: 6, rowSpan: 12 }
    expect(() => validateDesign(doc)).not.toThrow()
  })

  it('Go 共用样本在交付快照中完整保留；编辑和预览切换断点后不残留定位或跨度', async () => {
    const { doc, item, board } = fixture()
    const source = makeProject('布局', 1, 'form')
    source.design = doc
    const { site } = planDelivery(source)
    expect(site.design.pages).toEqual(doc.pages)
    const wrapper = mount(CanvasSurface, {
      props: { page: site.design.pages[0]!, preview: false, selectedId: null, assets: {}, device: 'desktop' },
    })
    const node = wrapper.get<HTMLElement>('[data-node-id="caption"]').element
    const parent = node.parentElement!
    expect(parent.dataset.flow).toBe('free')
    expect(node.style.position).toBe('absolute')
    // happy-dom 不解析嵌套 CSS min/max；实际边界与缩放距离由浏览器验收断言。
    expect(nodeStyle(item, item.style, undefined, board.style).left).toContain('80.5px')
    expect(node.style.top).toBe('24px')
    await wrapper.setProps({ device: 'tablet', preview: true })
    expect(parent.dataset.flow).toBe('grid')
    expect(node.style.position).toBe('')
    expect(node.style.left).toBe('')
    expect(node.style.gridColumn).toBe('span 2')
    expect(node.style.gridRow).toBe('span 2')
    await wrapper.setProps({ device: 'mobile' })
    expect(node.style.gridColumn).toBe('span 1')
    expect(node.style.gridRow).toBe('span 1')
    await wrapper.setProps({ device: 'desktop' })
    expect(node.style.gridColumn).toBe('')
    expect(node.style.position).toBe('absolute')
  })

  it('实例外壳接收源定位和局部跨度，内部自由容器只定位自己的直接子层', async () => {
    const { page, board } = fixture()
    const source = { ...makeNode('section'), reusable: true, style: { freeLayout: true, freeX: 33, freeY: 42 } }
    source.children = [{ ...makeNode('text'), style: { freeY: 16 } }]
    const instance = makeInstance(source)
    instance.tablet = { columnSpan: 3 }
    board.children = [instance]
    const wrapper = mount(CanvasSurface, {
      props: { page, preview: true, sources: new Map([[source.id, source]]), selectedId: null, assets: {}, device: 'desktop' },
    })
    const outer = wrapper.get<HTMLElement>('.yk-canvas-instance').element
    const root = wrapper.get<HTMLElement>('.yk-instance-surface > .yk-canvas-section').element
    expect(outer.style.top).toBe('42px')
    expect(root.style.position).toBe('')
    expect(wrapper.get<HTMLElement>('.yk-canvas-text').element.style.top).toBe('16px')
    await wrapper.setProps({ device: 'tablet' })
    expect(outer.style.gridColumn).toBe('span 3')
    expect(outer.dataset.columnSpan).toBe('3')
    expect(root.style.gridColumn).toBe('')
  })

  it('自由模式不覆盖百分比定位；关闭后绝对定位仍不参与跨行列', async () => {
    const { page, item, board } = fixture()
    Object.assign(item.style, { position: 'absolute', x: 35, y: 55 })
    board.mobile = { freeLayout: false, columns: 0, direction: 'row', wrap: true }
    const canvas = mount(CanvasSurface, {
      props: { page, selectedId: item.id, device: 'desktop', assets: {}, preview: false },
    })
    const layer = canvas.get<HTMLElement>('.yk-canvas-heading').element
    expect(layer.style.top).toBe('24px')
    expect(layer.getAttribute('draggable')).toBe('false')
    await canvas.setProps({ device: 'tablet' })
    expect(layer.style.top).toBe('55px')
    expect(layer.style.left).toBe('35%')
    expect(layer.style.gridColumn).toBe('')
    expect(layer.getAttribute('draggable')).toBe('true')
    await canvas.setProps({ device: 'mobile' })
    expect(layer.parentElement!.dataset.flow).toBe('row')
    expect(layer.parentElement!.style.flexWrap).toBe('wrap')
    expect(layer.style.left).toBe('35%')
  })
})

describe('布局的数值精调和继承', () => {
  function mountPanel(device: Device, container = false) {
    const { page, item, board } = fixture()
    const panel = mount(InspectorPanel, {
      attachTo: document.body,
      props: { page, pages: [page], device, node: container ? board : item, assets: {}, variables: [] },
    })
    const control = (label: string) => panel.get('[aria-label="' + label + '"]')
    const last = () => panel.emitted<[NodePatch, string?]>('patch')!.at(-1)!
    return { panel, control, last, board, item }
  }

  it('开关恢复只清当前端，已有列数不丢失', async () => {
    const { control, last, panel, board } = mountPanel('mobile', true)
    await control('自由布局').trigger('click')
    expect(last()[0]).toEqual({ mobile: { columns: 1, freeLayout: true } })
    await panel.setProps({ node: { ...board, ...last()[0] } })
    await control('恢复继承：自由布局').trigger('click')
    expect(last()[0]).toEqual({ mobile: { columns: 1 } })
  })

  it('跨列和跨行逐项恢复，窄屏提示实际列数', async () => {
    const { panel, control, last, item } = mountPanel('mobile')
    expect(panel.text()).toContain('当前网格限 1 列')
    await control('跨列').setValue('2')
    await control('跨列').trigger('keydown', { key: 'Enter' })
    expect(last()).toEqual([{ mobile: { rowSpan: 1, columnSpan: 2 } }, item.id + ':mobile:columnSpan'])
    await panel.setProps({ node: { ...item, ...last()[0] } })
    await control('恢复继承：跨行').trigger('click')
    expect(last()[0]).toEqual({ mobile: { columnSpan: 2 } })
    expect(document.activeElement).toBe(control('跨行').element)
  })

  it('继承自由模式，单轴输入并恢复不固化另一轴', async () => {
    const { panel, control, last, board, item } = mountPanel('desktop')
    await panel.setProps({ device: 'mobile', page: { ...panel.props('page'), nodes: [{ ...board, mobile: {} }] } })
    await control('自由位置 X').setValue('31.25')
    await control('自由位置 X').trigger('keydown', { key: 'Enter' })
    expect(last()[0]).toEqual({ mobile: { rowSpan: 1, freeX: 31.25 } })
    await panel.setProps({ node: { ...item, ...last()[0] } })
    await control('恢复继承：自由位置 X').trigger('click')
    expect(last()[0]).toEqual({ mobile: { rowSpan: 1 } })
  })
})

describe('自由布局变换', () => {
  it('父级吸附、坐标限幅、锁定与空移动不会破坏原定位数据', () => {
    const { item } = fixture()
    const frame = {
      parent: { left: 16, top: 32, width: 400, height: 300 },
      box: { left: 56, top: 52, width: 100, height: 60 },
      widthBase: 400,
      free: true,
    }
    expect(transform(frame, 'move', 107, 103, 4)).toMatchObject({
      guideX: 216, guideY: 182, changes: { freeX: 150, freeY: 120 },
    })
    expect(transform(frame, 'move', 1000, 5000, 0).changes).toEqual({ freeX: 368, freeY: 3200 })
    expect(transform(frame, 'move', -100, -100, 0).changes).toEqual({ freeX: 0, freeY: 0 })
    expect(transformPatch(item, 'desktop', transform(frame, 'move', 0, 0, 6).changes)).toBeNull()
    expect(transformPatch({ ...item, locked: true }, 'desktop', { freeX: 10 })).toBeNull()
    expect(transformPatch(item, 'desktop', { freeX: 80.5, freeY: 24 })).toBeNull()
  })

  it.each([50, 125, 200])('缩放 %i%%：按像素移动、一次撤销；跨列宽度含内侧列缝', (zoom) => {
    const { doc, item, board, page } = fixture()
    board.mobile = { freeLayout: true }
    const history = createHistory(doc)
    const sheet = document.createElement('div')
    const parent = document.createElement('div')
    const child = document.createElement('div')
    sheet.append(parent)
    parent.append(child)
    parent.dataset.flow = 'free'
    parent.style.cssText = 'padding: 20px; column-gap: 20px; border: 2px solid'
    const s = zoom / 100
    sheet.getBoundingClientRect = () => new DOMRect(12, -45, 624 * s, 450 * s)
    parent.getBoundingClientRect = sheet.getBoundingClientRect
    child.getBoundingClientRect = () => new DOMRect(12 + 82.5 * s, -45 + 26 * s, 120 * s, 50 * s)
    document.body.append(sheet)
    const frame = measureTransform(sheet, child, zoom, false)!
    const { changes } = transform(frame, 'move', 14, 0, 0)
    expect(changes).toEqual({ freeX: 94.5 })
    const patch = transformPatch(item, 'mobile', changes)!
    expect(patch).toEqual({ mobile: { rowSpan: 1, freeX: 94.5 } })
    history.dispatch(page.id, { type: 'patch', id: item.id, patch })
    const moved = history.doc
    history.undo()
    expect(history.doc).toBe(doc)
    history.redo()
    expect(history.doc).toBe(moved)
    parent.dataset.flow = 'grid'
    parent.dataset.columns = '4'
    child.dataset.columnSpan = '2'
    const grid = measureTransform(sheet, child, zoom, false)!
    sheet.remove()
    expect(grid.widthBase).toBe(280)
    expect(transform(grid, 'width', 20, 0, 0).changes).toEqual({ width: 50 })
  })
})
