// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { planDelivery } from '../delivery/manifest'
import { makeProject } from '../studio'
import { constraintFlow, fillConstraint, measuredSize } from './autoLayoutConstraints'
import { deviceStyle } from './canvasStyle'
import CanvasSurface from './CanvasSurface.vue'
import { createHistory, makeNode } from './engine'
import { layoutConversion } from './layoutConversion'
import LayoutPlacement from './LayoutPlacement.vue'
import type { NodeStyle } from './model'

enableAutoUnmount(afterEach)

function sample() {
  const root = makeNode('section')
  const child = makeNode('section')
  child.children = [makeNode('heading'), makeNode('text')]
  child.style = { widthMode: 'fixed', widthPx: 180, heightMode: 'hug' }
  child.mobile = { marginTop: 6 }
  root.style = { direction: 'row', gap: 16 }
  root.children = [child, makeNode('button')]
  const page = { id: 'home', name: '首页', nodes: [root] }
  const doc = { schemaVersion: 2 as const, pages: [page] }
  const panel = mount(LayoutPlacement, { props: {
    node: child, page, device: 'mobile', container: false, values: deviceStyle(child, 'mobile'),
    local: child.mobile, inherited: child.style,
  } })
  async function choose(name: string) {
    const button = panel.findAll('button').find((item) => item.text() === name)!
    await button.trigger('click')
    const local = panel.emitted<[NodeStyle]>('change')!.at(-1)![0]
    await panel.setProps({ local, values: { ...child.style, ...local } })
    return local
  }
  return { root, child, page, doc, panel, choose }
}

describe('嵌套尺寸约束', () => {
  it('按当前主轴分配剩余，不覆盖交叉轴、原像素和其他端，交付渲染与画布相同', async () => {
    const { choose, doc, child, page, panel } = sample()
    expect(await choose('内容撑开')).toEqual({ marginTop: 6, widthMode: 'hug' })
    expect(await choose('填充剩余')).toEqual({ marginTop: 6, widthMode: 'fill' })
    const mobile = await choose('2 份')
    expect(mobile).toEqual({ marginTop: 6, widthMode: 'fill', grow: 2 })
    await panel.get('[aria-label="恢复继承：尺寸约束"]').trigger('click')
    expect(panel.emitted('change')!.at(-1)).toEqual([{ marginTop: 6 }])
    const history = createHistory(doc)
    history.dispatch(page.id, { type: 'patch', id: child.id, patch: { mobile } })
    const source = makeProject('嵌套布局', 1, 'form')
    source.design = history.doc
    const exported = planDelivery(source).site.design.pages[0]
    const canvas = mount(CanvasSurface, { props: {
      page: history.doc.pages[0], device: 'mobile', preview: false, assets: {}, selectedId: null,
    } })
    const style = () => canvas.get<HTMLElement>('[data-node-id="' + child.id + '"]').element.style
    expect(style()).toMatchObject({ flexGrow: '2', height: 'fit-content', marginTop: '6px' })
    const before = style().cssText
    await canvas.setProps({ page: exported, preview: true })
    expect(style().cssText).toBe(before)
    await canvas.setProps({ device: 'desktop' })
    expect(style().width).toBe('180px')
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('纵排只改高度，父容器依赖内容时禁用同轴剩余分配', async () => {
    const { root, page, choose, panel } = sample()
    const parent = (style: NodeStyle) => panel.setProps({ page: { ...page, nodes: [{ ...root, style }] } })
    await parent({ heightMode: 'hug' })
    const fill = () => panel.findAll('button').find((item) => item.text() === '填充剩余')!
    expect(fill().attributes('disabled')).toBeDefined()
    await parent({ heightMode: 'fixed', heightPx: 400 })
    expect(await choose('填充剩余')).toEqual({ marginTop: 6, heightMode: 'fill' })
    await parent({ columns: 3 })
    expect(await choose('铺满单元格')).toEqual({ marginTop: 6, heightMode: 'fill', widthMode: 'fill' })
    expect(panel.find('[aria-label="剩余空间份额"]').exists()).toBe(false)
  })

  it('窄容器自动单列按实际高度分配，绝对定位、自由布局和页面不参与份额', () => {
    const parent = { columns: 2 }
    expect(fillConstraint(constraintFlow(parent, {}, 'column')).mode).toBe('heightMode')
    for (const flow of [constraintFlow(parent, { position: 'absolute' }),
      constraintFlow({ freeLayout: true }, {}), constraintFlow(undefined, {})] as const) {
      expect(fillConstraint(flow).flex).toBe(false)
    }
  })

  it('内容撑开的容器转自由布局保留小数尺寸，越界时不写任何子层', () => {
    const { root, page, doc } = sample()
    root.style = { widthMode: 'hug', heightMode: 'hug' }
    root.children[1].style.heightMode = 'fill'
    const layer = document.createElement('div')
    layer.dataset.nodeId = root.id
    layer.style.cssText = 'width: 326.5px; height: 128.25px; transform: scale(0.5)'
    root.children.forEach((child) => {
      const el = document.createElement('div')
      el.dataset.nodeId = child.id
      Object.defineProperties(el, {
        offsetParent: { value: layer }, offsetWidth: { value: 120 }, offsetHeight: { value: 50 },
      })
      layer.append(el)
    })
    document.body.append(layer)
    try {
      const history = createHistory(doc)
      history.dispatch(page.id, layoutConversion(root, 'tablet', layer)!)
      expect(history.doc.pages[0].nodes[0].tablet).toEqual({
        freeLayout: true, widthMode: 'fixed', widthPx: 326.5, heightMode: 'fixed', heightPx: 128.25,
      })
      expect(history.doc.pages[0].nodes[0].children[1].tablet).toMatchObject({ heightMode: 'fixed', heightPx: 50 })
      history.undo()
      expect(history.doc).toBe(doc)
      layer.style.height = '3201px'
      expect(layoutConversion(root, 'tablet', layer)).toBeUndefined()
      expect(measuredSize(layer, true, false)).toEqual({ widthMode: 'fixed', widthPx: 326.5 })
    } finally {
      layer.remove()
    }
  })
})
