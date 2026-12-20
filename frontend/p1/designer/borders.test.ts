// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NInputNumber } from 'naive-ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { planDelivery } from '../delivery/manifest'
import { makeProject } from '../studio'
import { edges } from './borders'
import { deviceStyle, nodeStyle } from './canvasStyle'
import { applyCommand, createHistory, makeNode, validateDesign } from './engine'
import InspectorPanel from './InspectorPanel.vue'
import { captureAppearance, pasteAppearance } from './styleClipboard'
import { directGrips } from './transformDirect'
import type { DesignDoc, DesignNode, NodePatch, NodeStyle } from './model'

enableAutoUnmount(afterEach)
const sample: NodeStyle = {
  borderWidth: 2, borderColor: '#123abc', borderLeftWidth: 12, borderTopWidth: 0,
  borderRightColor: '#ef1234', borderBottomStyle: 'double', borderLeftStyle: 'dotted',
  brightness: 111.5, contrast: 98.2, hueRotate: -33.5, sepia: 15, invert: 2.5,
}
function doc(node: DesignNode): DesignDoc {
  return { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [node] }] }
}

describe('四边边框、阴影与滤镜', () => {
  it('内边距手柄从各边框内沿起算，显式零宽不回落', () => {
    const box = { width: 500, height: 280, left: 0, top: 0 }
    const grips = directGrips(document.createElement('div'), box, 1, 'section', { ...sample, padding: 20 })
    const starts = Object.fromEntries(grips.map((grip) => [grip.field, grip.from]))
    expect(starts).toMatchObject({ paddingLeft: 12, paddingRight: 498, paddingTop: 0, paddingBottom: 278 })
  })
  it('缺省回落统一边框，断点按单属性继承，按钮保留不等宽点击区域', () => {
    const node = { ...makeNode('button'), style: sample, mobile: { borderLeftWidth: 0, borderColor: '#dddddd', invert: 0 } }
    const project = makeProject('站点', 2, 'form')
    project.design = doc(node)
    project.pages = ['首页']
    const delivered = planDelivery(project).site.design.pages[0].nodes[0]
    expect(nodeStyle(delivered, deviceStyle(delivered, 'desktop'))).toMatchObject({
      borderWidth: '0px 2px 2px 12px', borderColor: '#123abc #ef1234 #123abc #123abc',
      borderStyle: 'solid solid double dotted', '--yk-hit-offsets': '0px -2px -2px -12px',
      filter: 'brightness(111.5%) contrast(98.2%) hue-rotate(-33.5deg) sepia(15%) invert(2.5%)',
    })
    const mobile = nodeStyle(delivered, deviceStyle(delivered, 'mobile'))
    expect(mobile.borderWidth).toBe('0px 2px 2px 0px')
    expect(mobile.borderColor).toBe('#dddddd #ef1234 #dddddd #dddddd')
    expect(mobile.filter).not.toContain('invert')
    expect(nodeStyle(node, { borderWidth: 4 })).toMatchObject({ borderWidth: '4px', borderStyle: 'solid' })
  })
  it('文档校验与渲染防线均不接受任意 CSS、越界数或非枚举值', () => {
    const node = makeNode('text')
    for (const side of edges) {
      for (const invalid of [
        { [side.width]: 13 }, { [side.width]: -1 }, { [side.width]: 0.1 },
        { [side.line]: 'constructor' }, { [side.color]: '#123' }, { [side.color]: 'url(x)' },
        { [side.line]: 'url(x)' }, { [side.width]: 'url(x)' }, { hueRotate: 181 },
        { hueRotate: -181 }, { sepia: 101 }, { invert: -1 }, { sepia: 'url(x)' },
      ]) {
        expect(() => validateDesign(doc({ ...node, tablet: invalid as NodeStyle }))).toThrow()
        expect(JSON.stringify(nodeStyle(node, invalid as NodeStyle))).not.toContain('url(')
      }
    }
  })
  it('复制稀疏边框和细粒度滤镜，重复粘贴无变化，旧稿统一边框可覆盖指定边', () => {
    const source = { ...makeNode('text'), style: sample }
    const target = makeNode('text')
    const copy = captureAppearance(source, undefined, 'desktop')
    const first = applyCommand(doc(target), 'home', pasteAppearance(copy, [target], 'tablet')!)
    const result = first.pages[0].nodes[0]
    expect(result.tablet).toMatchObject(sample)
    expect(pasteAppearance(copy, [result], 'tablet')).toBeNull()
    const old = captureAppearance({ ...target, style: { borderWidth: 5, borderColor: '#998877' } }, undefined, 'desktop')
    const second = applyCommand(first, 'home', pasteAppearance(old, [result], 'tablet')!)
    expect(second.pages[0].nodes[0].tablet).toMatchObject({
      borderTopWidth: 5, borderLeftWidth: 5, borderRightColor: '#998877', borderBottomStyle: 'solid', hueRotate: 0,
    })
  })
  it('子面板按需挂载，单项恢复、内阴影复制与撤销相互隔离', async () => {
    const node = { ...makeNode('section'), style: sample, mobile: { gap: 10 } }
    const history = createHistory(doc(node))
    const { pages } = history.doc
    const wrapper = mount(InspectorPanel, {
      attachTo: document.body, props: { node, pages, device: 'mobile', page: pages[0], assets: {}, variables: [] },
    })
    const control = (name: string) => wrapper.get('[aria-label="' + name + '"]')
    async function apply() {
      const [patch, key] = wrapper.emitted<[NodePatch, string?]>('patch')!.at(-1)!
      history.dispatch('home', { type: 'patch', id: node.id, patch }, key)
      await wrapper.setProps({ node: history.doc.pages[0].nodes[0] })
      return patch.mobile
    }
    expect(wrapper.find('.edge-panel').exists()).toBe(false)
    await control('独立边框').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.edge-panel').exists()).toBe(true))
    await control('左边框').trigger('click')
    const width = wrapper.findAllComponents(NInputNumber).find((item) => item.props('inputProps')?.['aria-label'] === '左边框宽度')!
    expect(width.props('value')).toBe(12)
    width.vm.$emit('update:value', 0)
    expect(await apply()).toEqual({ gap: 10, borderLeftWidth: 0 })
    await control('左边框线型：虚线').trigger('click')
    expect(await apply()).toEqual({ gap: 10, borderLeftWidth: 0, borderLeftStyle: 'dashed' })
    await control('恢复继承：左边框宽度').trigger('click')
    expect(await apply()).toEqual({ gap: 10, borderLeftStyle: 'dashed' })
    expect(document.activeElement).toBe(control('左边框宽度').element.closest('[role="group"]'))
    await control('多层阴影').trigger('click')
    await control('添加内阴影').trigger('click')
    expect((await apply())?.shadows?.[0].inset).toBe(true)
    await control('复制阴影').trigger('click')
    const layers = (await apply())!.shadows!
    expect(layers).toHaveLength(2)
    expect(layers[0]).not.toBe(layers[1])
    history.undo()
    expect(history.doc.pages[0].nodes[0].mobile?.shadows).toHaveLength(1)
    history.undo()
    expect(history.doc.pages[0].nodes[0].mobile).toEqual({ gap: 10, borderLeftStyle: 'dashed' })
  })
})
