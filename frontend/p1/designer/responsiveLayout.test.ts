// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { planDelivery } from '../delivery/manifest'
import { makeProject } from '../studio'
import CanvasSurface from './CanvasSurface.vue'
import InspectorPanel from './InspectorPanel.vue'
import { deviceStyle, nodeStyle } from './canvasStyle'
import { createHistory, validateDesign } from './engine'
import { instanceLayout, makeInstance, projectInstance } from './instances'
import type { DesignDoc, DesignNode, Device, NodePatch } from './model'

enableAutoUnmount(afterEach)
const sample = readFileSync(resolve(import.meta.dirname, '../../../backend/internal/studioproject/testdata/responsive_layout.json'), 'utf8')
function fixture() {
  const board: DesignNode = JSON.parse(sample)
  const page = { id: 'home', name: '首页', nodes: [board] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  return { board, page, doc, child: board.children[0] }
}

describe('响应式布局契约', () => {
  it.each(['style', 'tablet', 'mobile'] as const)('%s 校验两轴、边距、轨道和吸顶', (key) => {
    const { doc, child } = fixture()
    validateDesign(doc)
    for (const invalid of [
      { widthMode: 'auto' }, { heightMode: 'percent' }, { widthMode: null }, { heightMode: true },
      { widthPx: 0 }, { heightPx: 3200.1 }, { widthPx: NaN }, { heightPx: '20px' }, { widthPx: Infinity },
      { marginTop: -1 }, { marginRight: false }, { marginBottom: 1.2 }, { marginLeft: 321 },
      { position: 'fixed' }, { stickyTop: -1 }, { stickyTop: 321 }, { track1: 0 }, { track2: 1.5 },
      { track3: '1fr' }, { track4: null }, { track5: [] }, { track6: 101 }, { track7: 1 },
    ]) {
      Object.assign(child, { [key]: invalid })
      expect(() => validateDesign(doc)).toThrow()
    }
    child[key] = { widthPx: 1, heightPx: 3200, marginRight: 320, marginTop: 0, track6: 100, stickyTop: 320 }
    validateDesign(doc)
  })

  it('交付保留三端字段，比例轨道与跨度共存，切换设备无残留', async () => {
    const { doc, page } = fixture()
    const source = makeProject('响应式布局', 1, 'form')
    source.design = doc
    const { site } = planDelivery(source)
    expect(site.design.pages).toEqual([page])
    const canvas = mount(CanvasSurface, {
      props: { page: site.design.pages[0], preview: false, device: 'desktop', assets: {}, selectedId: null },
    })
    const grid = canvas.get<HTMLElement>('.yk-canvas-section').element
    const item = canvas.get<HTMLElement>('.yk-canvas-heading').element
    expect(grid.style.gridTemplateColumns).toBe('minmax(0, 2fr) minmax(0, 3fr) minmax(0, 1fr)')
    expect(item.style.position).toBe('sticky')
    expect(item.style.gridColumn).toBe('span 2')
    expect(item.style.width).toBe('172.5px')
    await canvas.setProps({ device: 'tablet', preview: true })
    expect(grid.style.gridTemplateColumns).toBe('minmax(0, 1fr) minmax(0, 3fr) minmax(0, 1fr)')
    expect(item.style.width).toBe('75%')
    expect(item.style.marginLeft).toBe('0px')
    await canvas.setProps({ device: 'mobile' })
    expect(grid.style.gridTemplateColumns).toBe('')
    expect(grid.style.height).toBe('')
    expect(item.style.position).toBe('')
    expect(item.style.top).toBe('')
    expect(item.style.marginLeft).toBe('4px')
    expect(item.style.flexGrow).toBe('1')
    expect(item.style.alignSelf).toBe('stretch')
    await canvas.setProps({ device: 'desktop' })
    expect(item.style.flexBasis).toBe('')
    expect(item.style.top).toBe('8px')
  })

  it('固定不收缩，填充分配剩余空间，绝对与自由定位不重复叠加外边距', () => {
    const { child } = fixture()
    const size = nodeStyle(child, { ...child.style, grow: 3 }, undefined, { direction: 'row' })
    expect(size).toMatchObject({ width: '172.5px', flexGrow: 0, flexShrink: 0, height: 'fit-content' })
    expect(size.maxWidth).toContain('100% - 6px')
    expect(nodeStyle(child, { widthMode: 'fill', heightMode: 'fill', grow: 2 })).toMatchObject({
      width: 'auto', alignSelf: 'stretch', flexBasis: '0%', flexGrow: 2,
    })
    expect(nodeStyle(child, { widthMode: 'hug', heightMode: 'fixed', heightPx: 62, minHeight: 300 }))
      .toMatchObject({ width: 'fit-content', height: '62px', minHeight: '0px' })
    const free = nodeStyle(child, child.style, undefined, { freeLayout: true })
    expect(free).toMatchObject({ position: 'absolute', top: '0px' })
    expect(free.marginTop).toBeUndefined()
    const absolute = nodeStyle(child, { ...child.style, position: 'absolute', x: 50, y: 32, heightMode: 'fill' })
    expect(absolute).toMatchObject({ left: '50%', maxWidth: '50%', height: 'max(0px, 100% - 32px)' })
    expect(absolute.marginLeft).toBeUndefined()
  })

  it('实例只在外壳定位一次，内部容器保留列比例', () => {
    const { board } = fixture()
    const target = makeInstance(board)
    target.style = { marginTop: 10, widthMode: 'fill', position: 'sticky', stickyTop: 0, track1: 5 }
    const outer = instanceLayout(target, board, 'desktop')
    expect(outer).toMatchObject({ widthMode: 'fill', heightMode: 'fixed', heightPx: 600, marginTop: 10, stickyTop: 0 })
    const inner = projectInstance(target, board).page.nodes[0]
    expect(inner.style).toEqual({ columns: 3, track1: 5, track2: 3 })
    expect(inner.mobile?.heightMode).toBeUndefined()
  })

  it('组合保留可用轨道和稀疏断点，不重复套用父级的尺寸和外边距', () => {
    const { doc, board, child } = fixture()
    board.children.push({ ...child, id: 'other' })
    Object.assign(board.style, { track3: 9, marginLeft: 16 })
    const history = createHistory(doc)
    history.dispatch('home', { type: 'group', id: 'pair', ids: [child.id, 'other'] })
    const pair = history.doc.pages[0].nodes[0].children[0]
    expect(pair.style).toEqual({ columns: 2, track1: 2, track2: 3 })
    expect(pair.tablet).toEqual({ track1: 1 })
    expect(pair.mobile).toEqual({ columns: 0, direction: 'row' })
  })
})

function inspect(device: Device, container = false) {
  const { board, child, page, doc } = fixture()
  const node = container ? board : child
  const wrapper = mount(InspectorPanel, {
    attachTo: document.body,
    props: { node, device, page, pages: [page], assets: {}, variables: [] },
  })
  const field = (name: string) => wrapper.get('[aria-label="' + name + '"]')
  const patch = () => wrapper.emitted<[NodePatch, string?]>('patch')!.at(-1)![0]
  const change = async (label: string, value: string) => {
    await field(label).setValue(value)
    await field(label).trigger('keydown', { key: 'Enter' })
    await wrapper.setProps({ node: { ...node, ...patch() } })
  }
  return { doc, wrapper, node, field, patch, change }
}

describe('响应式布局面板', () => {
  it('浏览同类图层复用控件，换层不泄漏选区、焦点或未提交的角度', async () => {
    const { wrapper, node, field } = inspect('desktop')
    const title = () => wrapper.get<HTMLTextAreaElement>('textarea')
    const original = title().element
    const second = { ...node, id: 'second', text: '相同标题' }
    await wrapper.setProps({ node: second })
    expect(title().element).toBe(original)
    expect(original.value).toBe(second.text)
    original.focus()
    original.setSelectionRange(0, 2)
    await title().trigger('select')
    expect(field('选区加粗').attributes('disabled')).toBeUndefined()
    await wrapper.setProps({ node: { ...second, id: 'third' } })
    expect(title().element).not.toBe(original)
    expect(document.activeElement).not.toBe(original)
    expect(title().element.selectionStart).toBe(title().element.selectionEnd)
    await vi.dynamicImportSettled()
    const angle = field('旋转角度')
    await angle.trigger('pointerdown')
    await angle.setValue('123')
    await wrapper.setProps({ node: { ...node, style: { rotation: 42 } } })
    expect(field('旋转角度').element).not.toBe(angle.element)
    expect((field('旋转角度').element as HTMLInputElement).value).toBe('42')
    expect(wrapper.emitted('patch')).toBeUndefined()
  })

  it('只写当前端单轴，恢复像素值和模式保留原百分比、边距与其他端', async () => {
    const { wrapper, node, field, patch, change } = inspect('tablet')
    const mode = wrapper.findAllComponents(NSelect).find((select) => select.vm.$attrs['aria-label'] === '宽度模式')!
    mode.vm.$emit('update:value', 'fixed')
    await wrapper.setProps({ node: { ...node, ...patch() } })
    expect(wrapper.find('input[aria-label="宽度"]').exists()).toBe(false)
    await change('固定宽度', '128.5')
    expect(patch()).toEqual({ tablet: { marginLeft: 0, widthMode: 'fixed', widthPx: 128.5 } })
    await field('恢复继承：宽度模式').trigger('click')
    expect(patch()).toEqual({ tablet: { marginLeft: 0 } })
    expect(deviceStyle({ ...node, ...patch() }, 'desktop').width).toBe(75)
    expect(node.mobile?.widthMode).toBe('fill')
  })

  it('按边和吸顶偏移分别恢复，0 不等于未指定，恢复后归还焦点', async () => {
    const { field, patch, change } = inspect('tablet')
    await change('上外边距', '16')
    await change('吸顶偏移', '0')
    expect(patch()).toEqual({ tablet: { widthMode: 'percent', marginLeft: 0, marginTop: 16, stickyTop: 0 } })
    await field('恢复继承：上外边距').trigger('click')
    expect(patch()).toEqual({ tablet: { widthMode: 'percent', marginLeft: 0, stickyTop: 0 } })
    expect(document.activeElement).toBe(field('上外边距').element)
  })

  it('单列继承不固化相邻轨道，等分是一次撤销，锁定时拒绝命令', async () => {
    const { doc, node, wrapper, field, patch, change } = inspect('tablet', true)
    await change('第3列比例', '4')
    expect(patch()).toEqual({ tablet: { track1: 1, track3: 4 } })
    await field('恢复继承：第3列比例').trigger('click')
    expect(patch()).toEqual({ tablet: { track1: 1 } })
    await wrapper.get('.placement-heading .placement-switch').trigger('click')
    expect(patch()).toEqual({ tablet: { track1: 1, track2: 1 } })
    const history = createHistory(doc)
    const command = { type: 'patch' as const, id: node.id, patch: patch() }
    history.dispatch('home', command)
    expect(history.doc.pages[0].nodes[0].tablet).toEqual(patch().tablet)
    history.undo()
    expect(history.doc).toBe(doc)
    const locked = createHistory({ ...doc, pages: [{ ...doc.pages[0], nodes: [{ ...node, locked: true }] }] })
    expect(() => locked.dispatch('home', command)).toThrow(/解锁/)
  })
})
